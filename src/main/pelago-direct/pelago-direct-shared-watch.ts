// Commands that change the shared folders in a way nobody can read from their text, such as a script that writes a file.
// What is there is noted before and compared afterwards. The owner or a colleague may have changed a file meanwhile, so
// nothing is ever put back here: the employee is told, and the earlier content is kept for its undo.
import type { Dirent } from 'node:fs'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { forEachWithConcurrency } from '../../shared/concurrency/map-with-concurrency'
import { createReadOnce } from '../bots/pelago-org/pelago-shared-file-content-before'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { inspectCommandScripts } from './pelago-direct-script-inspect'
import {
  activeSharedReservedPathKeys,
  bindSharedFileWriteInspector,
  canonicalSharedGuardKey,
  getInFlightOrRecentSharedAuthor
} from './pelago-direct-shared-file-guard'
import { MAX_SAVED, MAX_SAVED_BYTES } from './pelago-direct-shared-folder-listing'
import { saveSharedFile, type SharedFileBefore } from './pelago-direct-shared-shell-gate'
import { isTimeInDoubt, makerBefore, type MakerBefore } from './pelago-direct-shared-watch-maker'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch-helpers'

type Noted = { path: string; stamp: string; size: number; changedAt: number; bornAt: number; modifiedAt: number }
type Saved = SharedFileBefore & { isNamed: boolean; modifiedAt: number }
export type SharedWatch = {
  since: number
  noted: ReadonlyMap<string, Noted>
  /** Files the command or its script names, with their content. */
  saved: ReadonlyMap<string, Saved>
  /** Files whose change is read from the command itself and recorded as such. */
  expected: ReadonlySet<string>
}
export type SharedOutcome = { changed: string[]; changedWithoutCopy: string[] }

const MAX_NOTED = 2000
const MAX_FOLDERS = 1000
const SAVED_AT_ONCE = 16
/** Without its name in the command a file is saved only when that is quick. */
const SMALL_FILE_BYTES = 2 * 1024 * 1024
/** Within this time a change of the employee's own file, by a command that names it, is taken for the command's. */
const QUICK_MS = 10_000

/** `isWhole`: every folder could be read, so what is not among them is not there. */
async function noteFolders(
  folders: readonly string[]
): Promise<{ noted: Map<string, Noted>; isWhole: boolean }> {
  const noted = new Map<string, Noted>()
  const open = [...folders]
  let isWhole = true
  for (let visited = 0; visited < open.length; visited += 1) {
    if (visited >= MAX_FOLDERS || noted.size >= MAX_NOTED) {
      return { noted, isWhole: false }
    }
    const folder = open[visited]!
    const entries = await readdir(windowsFsPath(folder), { withFileTypes: true }).catch(
      (): Dirent[] => {
        isWhole = false
        return []
      }
    )
    open.push(
      ...entries.filter((entry) => entry.isDirectory()).map((entry) => join(folder, entry.name))
    )
    const files = entries.filter((entry) => entry.isFile()).slice(0, MAX_NOTED - noted.size)
    const stats = await Promise.all(
      files.map((entry) => lstat(windowsFsPath(join(folder, entry.name))).catch(() => null))
    )
    stats.forEach((info, index) => {
      const path = join(folder, files[index]!.name)
      if (info) {
        noted.set(canonicalSharedGuardKey(path), {
          path,
          stamp: `${info.size}:${info.mtimeMs}`,
          size: info.size,
          changedAt: Math.max(info.mtimeMs, info.ctimeMs),
          bornAt: info.birthtimeMs,
          modifiedAt: info.mtimeMs
        })
      }
    })
  }
  return { noted, isWhole: isWhole && noted.size < MAX_NOTED }
}

/** The command and the scripts it starts, as far as they can be read. */
async function textsOf(
  command: string,
  cwd: string | undefined,
  ctx: DirectToolDispatchContext
): Promise<string> {
  const { pins } = inspectCommandScripts(command, ctx, cwd)
  const scripts = await Promise.all(
    pins.map(({ absPath }) => readFile(windowsFsPath(absPath), 'utf8').catch(() => ''))
  )
  return [command, ...scripts].join('\n').toLowerCase()
}

/** What is saved before the command: the files it names whatever their size, then the small ones, smallest first. A
 *  script may pick its files by a pattern that nobody can read, so all of an ordinary shared folder is saved. */
function filesAtRisk(
  noted: ReadonlyMap<string, Noted>,
  isNamed: (file: Noted) => boolean,
  isFolderNamed: boolean
): [string, Noted][] {
  const all = [...noted]
  const named = all.filter(([, file]) => isNamed(file)).slice(0, MAX_SAVED)
  let bytes = 0
  const others = all
    .filter(([, file]) => isFolderNamed && !isNamed(file) && file.size <= SMALL_FILE_BYTES)
    .sort(([, a], [, b]) => a.size - b.size)
    .filter(([, { size }]) => (bytes += size) <= MAX_SAVED_BYTES)
  return [...named, ...others].slice(0, MAX_SAVED)
}

export async function watchSharedFolders(
  command: string,
  cwd: string | undefined,
  ctx: DirectToolDispatchContext,
  known: readonly SharedFileBefore[]
): Promise<SharedWatch | null> {
  const folders = ctx.writableAllowedDirs ?? []
  if (folders.length === 0 || ctx.permissionMode === 'full-access') {
    return null
  }
  const since = Date.now()
  const [{ noted }, text] = await Promise.all([
    noteFolders(folders),
    textsOf(command, cwd, ctx)
  ])
  const expected = new Set(known.map(({ absPath }) => canonicalSharedGuardKey(absPath)))
  const reach = `${cwd ?? ''}\n${text}`.toLowerCase()
  const isFolderNamed = folders.some((folder) => reach.includes(basename(folder).toLowerCase()))
  const isNamed = ({ path }: Noted): boolean => text.includes(basename(path).toLowerCase())
  const saved = new Map<string, Saved>()
  const unexpected = new Map([...noted].filter(([key]) => !expected.has(key)))
  await forEachWithConcurrency(
    filesAtRisk(unexpected, isNamed, isFolderNamed),
    SAVED_AT_ONCE,
    async ([key, noticed]) => {
      const file = await saveSharedFile(noticed.path, ctx).catch(() => null)
      if (file?.before.blobId) {
        saved.set(key, { ...file, isNamed: isNamed(noticed), modifiedAt: noticed.modifiedAt })
      }
    }
  )
  return { since, noted, saved, expected }
}

/** For a command that was heard of only after it had begun: the older files that changed since then. Nothing could be
 *  saved, and a file that is gone is not seen. */
export async function watchSharedAfterwards(
  since: number,
  ctx: DirectToolDispatchContext
): Promise<SharedWatch | null> {
  const folders = ctx.writableAllowedDirs ?? []
  if (folders.length === 0 || ctx.permissionMode === 'full-access') {
    return null
  }
  const { noted } = await noteFolders(folders)
  const changed = [...noted].filter(([, file]) => file.changedAt >= since && file.bornAt < since)
  return {
    since,
    noted: new Map(changed.map(([key, file]) => [key, { ...file, stamp: 'unknown' }])),
    saved: new Map(),
    expected: new Set()
  }
}

const lookAt = (absPath: string, ctx: DirectToolDispatchContext) => ({
  absPath,
  callerBotId: ctx.botId ?? ctx.initialBotId ?? '',
  sessionId: ctx.sessionId,
  turnId: ctx.turnId,
  toolName: 'run_shell'
})

/** Whether somebody else's own tools wrote it meanwhile: that is in the records already. */
function isWrittenByOthers(key: string, since: number, callerBotId: string | undefined): boolean {
  const writer = getInFlightOrRecentSharedAuthor(key)
  return (
    writer !== null &&
    writer.botId !== callerBotId &&
    (activeSharedReservedPathKeys().has(key) || (writer.writtenAt ?? 0) >= since)
  )
}

/** Right after a command ended: what else changed in the shared folders, for the employee and for the record. */
export async function settleSharedAfterCommand(
  pre: {
    sharedWatch?: SharedWatch
    sharedOutcome?: SharedOutcome
    sharedFiles?: SharedFileBefore[]
  },
  ctx: DirectToolDispatchContext,
  callId: string
): Promise<string | null> {
  const bridge = ctx.pelagoDirectCollab?.executionGovernance
  const inspect = bindSharedFileWriteInspector(bridge)
  const watch = pre.sharedWatch
  if (!bridge || !inspect || !watch) {
    return null
  }
  const isQuick = Date.now() - watch.since <= QUICK_MS
  const { noted: now, isWhole } = await noteFolders(ctx.writableAllowedDirs ?? [])
  const outcome: SharedOutcome = { changed: [], changedWithoutCopy: [] }
  const lines: string[] = []
  const once = createReadOnce()
  const contentNow = (path: string) =>
    bridge.capturePreFileSnapshot({
      absPath: path,
      displayPath: path,
      isExternalSharedMutation: true,
      isBotHomeSession: true,
      readOnlyHashOnly: true
    })
  /** What cannot be read now is judged by its time alone. */
  const isAsBefore = async (noticed: Noted, at: Noted | undefined, saved: Saved | undefined) => {
    if (at?.stamp !== noticed.stamp || !saved || !isTimeInDoubt(noticed, at, watch.since)) {
      return at?.stamp === noticed.stamp
    }
    const live = await contentNow(noticed.path)
    return !live || live.sha256 === saved.before.sha256
  }
  for (const [key, noticed] of watch.noted) {
    const { path } = noticed
    const isGone = !now.has(key)
    const saved = watch.saved.get(key)
    if (
      watch.expected.has(key) ||
      (await isAsBefore(noticed, now.get(key), saved)) ||
      (isGone && !isWhole) ||
      isWrittenByOthers(key, watch.since, ctx.botId ?? ctx.initialBotId ?? undefined)
    ) {
      continue
    }
    const known = await inspect({ ...lookAt(path, ctx), forceSoleAuthor: true }).catch(() => null)
    // Somebody's own tool made it what it is now.
    if (known?.kind === 'block' ? known.author.botId : known && !isGone) {
      continue
    }
    if (!saved) {
      outcome.changedWithoutCopy.push(basename(path))
      continue
    }
    const live = await contentNow(path)
    if (live?.existed && live.sha256 === saved.before.sha256) {
      continue
    }
    // Asked only now: in a folder of hundreds of files the records took many times as long as the command.
    const maker = await makerBefore(saved, watch.since, inspect, { ...lookAt(path, ctx), once })
    if (maker.isOwn && isQuick) {
      pre.sharedFiles?.push(saved)
      continue
    }
    await bridge.recordFileAudit({
      sessionId: ctx.sessionId,
      turnId: ctx.turnId,
      botId: ctx.botId ?? ctx.initialBotId ?? undefined,
      callId,
      action: isGone ? 'exec.file_delete' : 'exec.file_write',
      op: isGone ? 'delete' : 'overwrite',
      isObserved: true,
      absPath: path,
      displayPath: path,
      before: saved.before,
      extraSecrets: ctx.secrets
    })
    outcome.changed.push(basename(path))
    lines.push(changedWords(path, maker, isGone, ctx.onOtherEngine === true))
  }
  if (outcome.changedWithoutCopy.length > 0) {
    lines.push(
      `Changed or gone in the shared folder while this ran, and no copy was saved: ${outcome.changedWithoutCopy.map((name) => `"${name}"`).join(', ')}. If that was this command and the file is not yours, say so in your report.`
    )
  }
  pre.sharedOutcome = lines.length > 0 ? outcome : undefined
  return lines.length > 0 ? `[Pelago] ${lines.join('\n')}` : null
}

function changedWords(
  absPath: string,
  { isOwn, author, freeName }: MakerBefore,
  isGone: boolean,
  onOtherEngine: boolean
): string {
  const whose = isOwn ? 'your own' : author ? `the work of ${author}` : 'not your own'
  const undo = onOtherEngine
    ? `\`pelago bot doc undo --file "${absPath}"\``
    : `undo_file_change with path "${absPath}"`
  return [
    `"${basename(absPath)}" in the shared folder (${whose}) ${isGone ? 'is gone' : 'has changed'} since this command started. Nobody can tell whether the command did it or somebody else meanwhile. Its earlier content is saved.`,
    `If it was this command, bring it back with ${undo}${freeName ? ` and save yours under a free name, such as "${freeName}"` : ''}. If it was not, leave the file alone.`
  ].join(' ')
}
