// The rule for files in the shared folders, for every engine: a free name is free, a name somebody already used is
// refused with a free one, one's own file may be changed or deleted once its content is saved, and anybody else's
// is the owner's to decide, in one sheet for the whole command.
import { basename } from 'node:path'
import { forEachWithConcurrency, mapWithConcurrency } from '../../shared/concurrency/map-with-concurrency'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import type { PelagoExecFileBeforeSnapshot } from '../../shared/ztc-bots/pelago-governance-contract'
import {
  activeSharedReservedPathKeys,
  bindSharedFileWriteInspector,
  canonicalSharedGuardKey,
  getInFlightOrRecentSharedAuthor
} from './pelago-direct-shared-file-guard'
import { type SharedRename, sharedRenames } from './pelago-direct-shared-renames'
import { sharedShellFiles } from './pelago-direct-shared-shell-files'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'

export type SharedFileBefore = {
  absPath: string
  displayPath: string
  before: PelagoExecFileBeforeSnapshot
}

export type SharedShellVerdict = {
  refusal?: string
  /** Taken away and the employee's own, with the content saved. */
  own: string[]
  /** Deleted in the employee's own folder, with the content saved; a whole folder by its own name. */
  ownDeletes: string[]
  /** Something of the employee's own would be gone for good. */
  losesOwn?: boolean
  /** Taken away and somebody else's, as the owner reads them: `plan.docx (Bob)`. */
  others: { path: string; label: string }[]
  /** Those of them that only get a free name in their folder; there when the command does nothing else that is not
   *  listed above. */
  renames?: SharedRename[]
}

const SAVED_AT_ONCE = 16

type Ctx = Pick<
  DirectToolDispatchContext,
  | 'botId'
  | 'initialBotId'
  | 'sessionId'
  | 'turnId'
  | 'isBotHomeSession'
  | 'worktreeId'
  | 'pelagoDirectCollab'
  | 'writableAllowedDirs'
  | 'launchDirectory'
>

/** Its content before the step, kept so that the step can be undone. */
export async function saveSharedFile(absPath: string, ctx: Ctx): Promise<SharedFileBefore | null> {
  const before = await ctx.pelagoDirectCollab?.executionGovernance?.capturePreFileSnapshot({
    absPath,
    displayPath: absPath,
    isExternalSharedMutation: !isPathWithinFolderCaseAware(absPath, ctx.launchDirectory),
    isBotHomeSession: ctx.isBotHomeSession === true,
    worktreeId: ctx.worktreeId,
    readOnlyHashOnly: false
  })
  return before ? { absPath, displayPath: absPath, before } : null
}

/** Whether the employee made this shared file, alone, and nobody touched it since; with the author's name if not. */
export async function sharedFileOwner(
  absPath: string,
  ctx: Ctx
): Promise<{ isOwn: boolean; label: string }> {
  const inspect = bindSharedFileWriteInspector(ctx.pelagoDirectCollab?.executionGovernance)
  const callerBotId = ctx.botId ?? ctx.initialBotId
  const found =
    inspect && callerBotId
      ? await inspect({
          absPath,
          callerBotId,
          sessionId: ctx.sessionId,
          turnId: ctx.turnId,
          toolName: 'run_shell',
          forceSoleAuthor: true
        }).catch(() => null)
      : null
  const author = found?.kind === 'block' ? found.author.actorName : null
  return {
    isOwn: found?.kind === 'allow' && found.reason === 'self_authored',
    label: author ? `${basename(absPath)} (${author})` : basename(absPath)
  }
}

/** The same for the file tool. */
export async function isOwnSharedDelete(
  toolName: string,
  absPath: string | undefined,
  saved: PelagoExecFileBeforeSnapshot | null,
  ctx: Ctx & Pick<DirectToolDispatchContext, 'actsForOwner' | 'readOnlyMode'>
): Promise<boolean> {
  return (
    toolName === 'delete_file' &&
    absPath !== undefined &&
    Boolean(saved?.blobId) &&
    ctx.actsForOwner === true &&
    ctx.readOnlyMode == null &&
    (await sharedFileOwner(absPath, ctx)).isOwn
  )
}

const UNREAD =
  'Nothing was run. Which files of the shared folder this touches could not be found out. Name each file in full, one step at a time.'

/** Never throws: a check that fails is no yes and no question, the command is handed back. */
export async function judgeSharedShellFiles(
  command: string,
  cwd: string | undefined,
  ctx: Ctx
): Promise<SharedShellVerdict | null> {
  try {
    return await judgeFiles(command, cwd, ctx)
  } catch (error) {
    console.warn('[shared-files] a command could not be checked', error)
    return { refusal: UNREAD, own: [], ownDeletes: [], others: [] }
  }
}

async function judgeFiles(
  command: string,
  cwd: string | undefined,
  ctx: Ctx
): Promise<SharedShellVerdict | null> {
  const files = sharedShellFiles(command, cwd, ctx)
  const inspect = bindSharedFileWriteInspector(ctx.pelagoDirectCollab?.executionGovernance)
  const callerBotId = ctx.botId ?? ctx.initialBotId
  if (!files) {
    return null
  }
  const verdict: SharedShellVerdict = { own: [], ownDeletes: [], others: [], losesOwn: files.losesOwn }
  if (files.hasUnknown) {
    return {
      ...verdict,
      refusal:
        'Nothing was run. Which files of the shared folder this touches cannot be told. Name each file in full, or hand in a folder under a new name.'
    }
  }
  for (const absPath of inspect && callerBotId ? files.puts : []) {
    const decision = await inspect!({
      absPath,
      callerBotId: callerBotId!,
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      toolName: 'run_shell',
      inFlightOrRecentAuthor: getInFlightOrRecentSharedAuthor(canonicalSharedGuardKey(absPath)),
      reservedPathKeys: activeSharedReservedPathKeys()
    })
    if (decision.kind === 'block') {
      return { ...verdict, refusal: `Nothing was run. ${decision.message}` }
    }
    if (decision.kind === 'allow' && decision.reason === 'not_existing') {
      continue
    }
    const saved = await saveSharedFile(absPath, ctx)
    if (saved?.before.existed && !saved.before.blobId) {
      return {
        ...verdict,
        refusal: `Nothing was run. "${basename(absPath)}" is there already and could not be saved for undo. Choose another name.`
      }
    }
  }
  for (const absPath of files.edits) {
    if (!(await saveSharedFile(absPath, ctx))?.before.blobId) {
      return {
        ...verdict,
        refusal: `Nothing was run. "${basename(absPath)}" could not be saved for undo. Change it with your file editing tool.`
      }
    }
  }
  for (const absPath of files.takes) {
    const { isOwn, label } = await sharedFileOwner(absPath, ctx)
    if (isOwn && (await saveSharedFile(absPath, ctx))?.before.blobId) {
      verdict.own.push(absPath)
    } else {
      verdict.others.push({ path: absPath, label })
    }
  }
  // What is asked about anyway need not be saved twice.
  const saved = new Set<string>()
  await forEachWithConcurrency(files.losesOwn ? [] : files.ownDeletes, SAVED_AT_ONCE, async (absPath) => {
    const before = (await saveSharedFile(absPath, ctx))?.before
    if (before?.blobId) {
      saved.add(absPath)
    } else if (before?.existed !== false) {
      // A replaced file is named nowhere in the question, so it must not go unsaved.
      verdict.losesOwn = true
    }
  })
  const savedFolders = files.ownFolders.filter((folder) => folder.files.every((file) => saved.has(file)))
  verdict.ownDeletes.push(...saved, ...savedFolders.map(({ path }) => path))
  const only = verdict.others.length > 0 && !verdict.losesOwn ? sharedRenames(command, cwd, ctx) : null
  const listed = new Set([...verdict.own, ...verdict.ownDeletes, ...verdict.others.map(({ path }) => path)])
  const renames = only?.renames.filter(({ from }) => verdict.others.some(({ path }) => path === from)) ?? []
  return only?.deletes.every((path) => listed.has(path)) && renames.length > 0 ? { ...verdict, renames } : verdict
}

/** What a command is about to change in the shared folders, for its record. */
export async function sharedFilesBefore(
  command: string,
  cwd: string | undefined,
  ctx: Ctx
): Promise<SharedFileBefore[]> {
  const files = sharedShellFiles(command, cwd, ctx)
  const paths = [
    ...new Set([
      ...(files?.takes ?? []),
      ...(files?.ownDeletes ?? []),
      ...(files?.puts ?? []),
      ...(files?.edits ?? [])
    ])
  ]
  const saved = await mapWithConcurrency(paths, SAVED_AT_ONCE, (path) => saveSharedFile(path, ctx))
  return saved.filter((file) => file !== null)
}

/** Writes down what really became of them, so that they can be undone and are known as the employee's own. */
export async function recordSharedFiles(
  files: readonly SharedFileBefore[],
  ctx: DirectToolDispatchContext,
  basis: {
    callId: string
    approvedProposalId?: string
    ownerSaidSo?: Parameters<
      NonNullable<
        NonNullable<DirectToolDispatchContext['pelagoDirectCollab']>['executionGovernance']
      >['recordFileAudit']
    >[0]['ownerSaidSo']
  }
): Promise<void> {
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  for (const { absPath, displayPath, before } of files) {
    const now = await bridge?.capturePreFileSnapshot({
      absPath,
      displayPath,
      isExternalSharedMutation: before.zoneKind === 'shared_deliverable',
      isBotHomeSession: ctx.isBotHomeSession === true,
      worktreeId: ctx.worktreeId,
      readOnlyHashOnly: true
    })
    if (!bridge || !now || (now.existed === before.existed && now.sha256 === before.sha256)) {
      continue
    }
    const op = !now.existed ? 'delete' : before.existed ? 'overwrite' : 'create'
    await bridge.recordFileAudit({
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      botId: ctx.botId ?? ctx.initialBotId ?? undefined,
      extraSecrets: ctx.secrets,
      action: op === 'delete' ? 'exec.file_delete' : 'exec.file_write',
      op,
      absPath,
      displayPath,
      before,
      ...basis
    })
  }
}
