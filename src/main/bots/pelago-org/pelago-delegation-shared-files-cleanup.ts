// 7-day cleanup, directive prompt lines, and staging hooks for delegation shared reference files.
import { lstat, rmdir, unlink } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../shared/bot-types'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type {
  PelagoDelegationRecord,
  PelagoDelegationSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  isDescendantOrEqual,
  isENOENT
} from '../../filesystem/local-file-io/filesystem-path-containment'
import { assertNoSymlinkBetween, PathSandboxError } from '../../pelago-direct/pelago-direct-path-primitives'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botsRootFolder } from '../bot-home'
import {
  stageDelegationSharedFiles,
  validateSharedFilesForDispatch,
  type ValidatedSharedFileSource
} from './pelago-delegation-shared-files'
import { failDelegationDispatch } from './pelago-delegation-dispatch-failure'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

export const PELAGO_DELEGATION_RECEIVED_DIRNAME = 'received'
export const PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS = 7 * 24 * 60 * 60 * 1_000

export function resolveOptionalBotsRoot(explicit?: string | null): string | null {
  if (explicit !== undefined) {
    return explicit || null
  }
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    return botsRootFolder()
  } catch {
    return null
  }
}

export function safeDelegationReceivedDirName(delegationId: string): string {
  const cleaned = delegationId.trim().replace(/[^A-Za-z0-9._-]/g, '_')
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.startsWith('.')) {
    throw new PathSandboxError(`Invalid delegation id for shared files: ${delegationId}`)
  }
  return cleaned
}

/** Deletes ONLY the exact files Pelago copied into `received/<delegationId>/`, leaving any employee files intact. */
export async function cleanupStagedDelegationSharedFiles(args: {
  files: readonly PelagoDelegationSharedFile[]
  delegationId: string
  botsRoot?: string | null
}): Promise<{ cleanedAll: boolean; removedCount: number }> {
  if (args.files.length === 0) {
    return { cleanedAll: true, removedCount: 0 }
  }
  const root = resolveOptionalBotsRoot(args.botsRoot)
  if (!root) {
    return { cleanedAll: false, removedCount: 0 }
  }
  const realBotsRoot = resolve(
    await realpathAcrossWslDriveMount(windowsFsPath(resolve(root))).catch(() => resolve(root))
  )
  const expectedDirName = safeDelegationReceivedDirName(args.delegationId)
  const dirsToPrune = new Set<string>()
  let hadError = false
  let removedCount = 0

  for (const file of args.files) {
    const fileAbs = resolve(windowsFsPath(file.path))
    if (!isDescendantOrEqual(fileAbs, realBotsRoot)) {
      continue
    }
    const relSegs = relative(realBotsRoot, fileAbs).split(/[\\/]+/).filter(Boolean)
    if (
      relSegs.length !== 4 ||
      relSegs[1] !== PELAGO_DELEGATION_RECEIVED_DIRNAME ||
      relSegs[2] !== expectedDirName ||
      relSegs[3] !== file.name
    ) {
      continue
    }
    const parentDir = dirname(fileAbs)
    try {
      await assertNoSymlinkBetween(realBotsRoot, parentDir)
      const info = await lstat(windowsFsPath(fileAbs))
      if (info.isSymbolicLink() || !info.isFile()) {
        continue
      }
      await unlink(windowsFsPath(fileAbs))
      removedCount += 1
      dirsToPrune.add(parentDir)
    } catch (error) {
      if (isENOENT(error)) {
        dirsToPrune.add(parentDir)
      } else {
        hadError = true
      }
    }
  }
  for (const dir of dirsToPrune) {
    await rmdir(windowsFsPath(dir)).catch(() => undefined)
    await rmdir(windowsFsPath(dirname(dir))).catch(() => undefined)
  }
  return { cleanedAll: !hadError, removedCount }
}

/** Sweeps accepted/canceled delegations older than 7 days and cleans Pelago-copied shared reference files. */
export async function sweepExpiredDelegationSharedFiles(
  deps: Pick<PelagoSupervisorDeps, 'store' | 'botsRoot'>,
  now: number
): Promise<number> {
  const cutoff = now - PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS
  const candidates = await Promise.resolve(
    deps.store().listExpiredSharedFilesCandidates(cutoff)
  ).catch(() => [])
  let cleanedDelegations = 0
  for (const record of candidates) {
    if (!record.sharedFiles || record.sharedFiles.length === 0) {
      await Promise.resolve(
        deps.store().markSharedFilesCleaned(record.delegationId, now)
      ).catch(() => undefined)
      continue
    }
    const res = await cleanupStagedDelegationSharedFiles({
      files: record.sharedFiles,
      delegationId: record.delegationId,
      botsRoot: deps.botsRoot
    }).catch(() => ({ cleanedAll: false, removedCount: 0 }))
    if (res.cleanedAll) {
      await Promise.resolve(
        deps.store().markSharedFilesCleaned(record.delegationId, now)
      ).catch(() => undefined)
      cleanedDelegations += 1
    }
  }
  return cleanedDelegations
}

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${bytes} B`
}

/** Formats the directive section telling the assignee these files were already gathered by the issuer. */
export function formatSharedReferenceFilesPromptLines(
  files: readonly PelagoDelegationSharedFile[] | undefined,
  issuer: Bot | null
): string[] {
  if (!files || files.length === 0) {
    return []
  }
  const who = issuer ? inlineUntrusted(issuer.name) : 'your owner'
  const list = files
    .map((f) => `- ${inlineUntrusted(f.path, 512).replaceAll('`', "'")} (${formatByteSize(f.sizeBytes)})`)
    .join('\n')
  return [
    `Shared Reference Files (already gathered by ${who}; fixed snapshot at dispatch time — later edits to the originals will not appear here; do not re-query the same data; if anything looks wrong or stale, mention it in your report; pass these files on when dispatching subtasks):`,
    fenceQuotedText(list)
  ]
}

/** Validates issuer-attached shared files before creating the delegation row. */
export async function prepareDispatchSharedFiles(
  deps: Pick<PelagoSupervisorDeps, 'botsRoot' | 'resolveIssuerReadScope'>,
  input: {
    issuerBot: Bot | null
    issuerSessionId?: string | null
    sharedFiles?: readonly string[]
    readonlyAllowedFiles?: readonly string[]
  }
): Promise<ValidatedSharedFileSource[]> {
  if (!input.sharedFiles || input.sharedFiles.length === 0) {
    return []
  }
  const issuerReadScope = input.issuerBot
    ? await deps.resolveIssuerReadScope?.(
        input.issuerBot,
        input.issuerSessionId,
        input.readonlyAllowedFiles
      )
    : null
  return validateSharedFilesForDispatch({
    rawPaths: input.sharedFiles,
    issuerBot: input.issuerBot,
    botsRoot: deps.botsRoot,
    issuerReadScope,
    readonlyAllowedFiles: input.readonlyAllowedFiles
  })
}

/** Stages validated files into `<assignee>/received/<delegationId>/` and records them in SQLite (failing cleanly on error). */
export async function stageAndRecordDispatchSharedFiles(
  deps: PelagoSupervisorDeps,
  created: PelagoDelegationRecord,
  target: Pick<Bot, 'folder'>,
  validated: readonly ValidatedSharedFileSource[],
  now: number
): Promise<PelagoDelegationRecord> {
  if (validated.length === 0) {
    return created
  }
  let staged: PelagoDelegationSharedFile[] = []
  try {
    staged = await stageDelegationSharedFiles({
      sources: validated,
      delegationId: created.delegationId,
      assigneeBot: target,
      botsRoot: deps.botsRoot
    })
    const recorded = await deps.store().updateDelegation(
      created.delegationId,
      { sharedFilesJson: JSON.stringify(staged) },
      now,
      ['assigned']
    )
    return recorded ?? { ...created, sharedFiles: staged }
  } catch (error) {
    await cleanupStagedDelegationSharedFiles({
      files: staged,
      delegationId: created.delegationId,
      botsRoot: deps.botsRoot
    }).catch(() => undefined)
    await failDelegationDispatch(deps, created.delegationId, 'Shared file staging failed', error, now)
    throw error
  }
}
