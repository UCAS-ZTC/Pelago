// Target resolution, delegation-lineage ownership, live file checks, and `--list` formatting for employee file undo.
import { lstat } from 'node:fs/promises'
import { relative } from 'node:path'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoExecFileBeforeSnapshot,
  PelagoGovernanceAuditRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import {
  assertNoSymlinkBetween,
  isSensitiveWorkspaceSecretPath,
  PathSandboxError,
  resolveSandboxedWritePath
} from '../../pelago-direct/pelago-direct-path-sandbox'
import { isOrdinaryDatabaseFile } from '../../pelago-direct/pelago-direct-database-names'
import { hasSensitiveExternalRelativePath } from '../../pelago-direct/pelago-direct-readonly-allowlist'
import { hasProtectedWritableExternalPath } from '../../pelago-direct/pelago-direct-writable-allowlist'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { sameSession } from '../bot-turn-for'
import { outsideUndoTarget } from './pelago-employee-file-undo-outside'
import {
  BLOB_SNAPSHOT_MAX_BYTES,
  readContentAddressedBlob,
  readRegularFileBytesSafe
} from './pelago-exec-snapshot-blobs'
import {
  describeAuditActionVerb,
  describeConflictActor,
  describeSnapshotUnavailableReason,
  formatByteSize,
  formatUndoClockTime,
  normalizeAuditPath,
  sameNormalizedPath,
  type AuditOwnership,
  type ParsedFileAudit
} from './pelago-employee-file-undo-types'

export type LiveFileCheck =
  | { kind: 'missing' }
  | { kind: 'oversized'; byteLength: number; mtimeMs?: number }
  | { kind: 'ok'; bytes: Buffer; sha256: string; mtimeMs?: number }

export type ResolvedUndoTarget = {
  realRoot: string
  targetAbs: string
  displayPath: string
  relPosix: string
}

const MAX_DELEGATION_DEPTH = 10
const MAX_LIST_ROWS = 20

export const isEligibleOwnership = (ownership: AuditOwnership): boolean =>
  ownership.kind === 'self' || ownership.kind === 'subordinate_delegation'

/** Validates that `rawPath` is inside caller's writable folders, non-symlink, and not protected/secret. */
export async function resolveAuthorizedUndoTarget(
  launchDirectory: string,
  rawPath: string,
  writableAllowedDirs?: readonly string[]
): Promise<ResolvedUndoTarget> {
  let resolved: Awaited<ReturnType<typeof resolveSandboxedWritePath>>
  try {
    resolved = await resolveSandboxedWritePath(launchDirectory, rawPath, { writableAllowedDirs })
  } catch (error) {
    const outside = error instanceof PathSandboxError ? await outsideUndoTarget(rawPath) : null
    if (outside) {
      return outside
    }
    throw error
  }
  const realRoot = normalizeAuditPath(resolved.realRoot)
  const targetAbs = normalizeAuditPath(resolved.targetPath)
  const relPosix = relative(realRoot, targetAbs).replaceAll('\\', '/')
  if (
    !relPosix ||
    relPosix.startsWith('..') ||
    hasProtectedWritableExternalPath(relPosix) ||
    ((hasSensitiveExternalRelativePath(relPosix) || isSensitiveWorkspaceSecretPath(relPosix)) &&
      !isOrdinaryDatabaseFile(relPosix))
  ) {
    throw new Error(`Cannot undo protected or sensitive file "${resolved.displayPath}".`)
  }
  await assertNoSymlinkBetween(realRoot, targetAbs)
  const info = await lstat(windowsFsPath(targetAbs)).catch((err: unknown) =>
    isENOENT(err) ? null : Promise.reject(err)
  )
  if (info?.isSymbolicLink()) {
    throw new Error(`Refusing to undo through symbolic link "${resolved.displayPath}".`)
  }
  if (info && !info.isFile()) {
    throw new Error(`Cannot undo "${resolved.displayPath}": target is not a regular file.`)
  }
  return { realRoot, targetAbs, displayPath: resolved.displayPath, relPosix }
}

export async function createOwnershipClassifier(
  runtime: OrcaRuntimeService,
  callerBotId: string,
  callerSessionId: string
): Promise<(record: PelagoGovernanceAuditRecord, afterSessionId?: string) => Promise<AuditOwnership>> {
  const delegations: PelagoDelegationRecord[] = await runtime.pelagoOrg
    .listDelegations({ limit: 500 })
    .catch(() => [])
  const byId = new Map<string, PelagoDelegationRecord>(
    delegations.map((d): [string, PelagoDelegationRecord] => [d.delegationId, d])
  )
  const loadDelegation = async (id: string): Promise<PelagoDelegationRecord | null> => {
    if (byId.has(id)) {
      return byId.get(id)!
    }
    const storeRef = typeof runtime.pelagoOrg.store === 'function' ? runtime.pelagoOrg.store() : null
    const fetched = await storeRef?.getDelegation(id).catch(() => null)
    if (fetched) {
      byId.set(id, fetched)
    }
    return fetched ?? null
  }
  const delegationCache = new Map<string, string | null>()
  const rootCallerDelegation = async (delegationId: string): Promise<string | null> => {
    if (delegationCache.has(delegationId)) {
      return delegationCache.get(delegationId)!
    }
    let curId: string | null = delegationId
    for (let hop = 0; hop < MAX_DELEGATION_DEPTH && curId; hop += 1) {
      const rec = await loadDelegation(curId)
      if (!rec) {
        break
      }
      if (
        rec.issuerBotId === callerBotId &&
        (!rec.issuerSessionId || sameSession(rec.issuerSessionId, callerSessionId))
      ) {
        delegationCache.set(delegationId, rec.delegationId)
        return rec.delegationId
      }
      curId = rec.parentDelegationId
    }
    delegationCache.set(delegationId, null)
    return null
  }
  return async (record, afterSessionId) => {
    if (record.actorKind === 'owner') {
      return { kind: 'owner' }
    }
    if (record.actorBotId === callerBotId) {
      return !afterSessionId || sameSession(afterSessionId, callerSessionId)
        ? { kind: 'self' }
        : { kind: 'other_chat' }
    }
    if (record.delegationId) {
      const rootId = await rootCallerDelegation(record.delegationId)
      if (rootId) {
        return { kind: 'subordinate_delegation', rootDelegationId: rootId }
      }
    }
    return { kind: 'other_bot', actorName: record.actorBotName || 'another employee' }
  }
}

export async function readLiveFileWithMtime(absPath: string): Promise<LiveFileCheck> {
  const read = await readRegularFileBytesSafe(absPath, BLOB_SNAPSHOT_MAX_BYTES)
  if (read.kind === 'missing') {
    return read
  }
  const st = await lstat(windowsFsPath(absPath)).catch(() => null)
  return { ...read, ...(st ? { mtimeMs: st.mtimeMs } : {}) }
}

export async function tryLoadBeforeBytes(
  before: PelagoExecFileBeforeSnapshot
): Promise<{ ok: true; bytes: Buffer | null } | { ok: false; reason: string }> {
  if (before.irreversible === true) {
    return { ok: false, reason: describeSnapshotUnavailableReason(before, false) }
  }
  if (!before.existed) {
    return { ok: true, bytes: null }
  }
  if (typeof before.blobId === 'string' && typeof before.sha256 === 'string') {
    try {
      return { ok: true, bytes: await readContentAddressedBlob(before.blobId, before.sha256) }
    } catch {
      return { ok: false, reason: describeSnapshotUnavailableReason(before, true) }
    }
  }
  if (typeof before.inlineText === 'string') {
    return { ok: true, bytes: Buffer.from(before.inlineText, 'utf8') }
  }
  return { ok: false, reason: describeSnapshotUnavailableReason(before, true) }
}

export function detectLiveMismatch(audit: ParsedFileAudit, live: LiveFileCheck): string | null {
  if (audit.after.op === 'delete') {
    if (live.kind === 'missing') {
      return null
    }
    const when = live.mtimeMs ? ` at ${formatUndoClockTime(live.mtimeMs)}` : ''
    return `a new file was created at this path outside Pelago${when}`
  }
  if (live.kind === 'missing') {
    return 'the file was removed or moved outside Pelago after the recorded change'
  }
  if (live.kind === 'oversized') {
    return 'the file was modified outside Pelago and now exceeds the 100 MB safety backup limit'
  }
  if (typeof audit.after.sha256 === 'string' && audit.after.sha256 && live.sha256 !== audit.after.sha256) {
    const when = live.mtimeMs ? ` at ${formatUndoClockTime(live.mtimeMs)}` : ''
    return `the file was modified outside Pelago (likely by the owner or another program)${when}`
  }
  return null
}

/** What undo takes back when no number is given: the whole batch of an earlier turn, which is what "undo that" means.
 *  Within the turn that made the changes the employee goes back one at a time: it may want its version before last. */
export function selectDefaultUndoBatch(
  eligibleChain: readonly ParsedFileAudit[],
  currentTurnId?: string
): ParsedFileAudit[] {
  const head = eligibleChain[0]!
  if (head.ownership.kind === 'subordinate_delegation') {
    const rootDel = head.ownership.rootDelegationId
    const batch: ParsedFileAudit[] = [head]
    for (let i = 1; i < eligibleChain.length; i += 1) {
      const next = eligibleChain[i]!
      if (next.ownership.kind === 'subordinate_delegation' && next.ownership.rootDelegationId === rootDel) {
        batch.push(next)
      } else {
        break
      }
    }
    return batch
  }
  const { turnId, sessionId } = head.after
  if (!turnId || (turnId === currentTurnId && head.ownership.kind === 'self')) {
    return [head]
  }
  const batch: ParsedFileAudit[] = [head]
  for (let i = 1; i < eligibleChain.length; i += 1) {
    const next = eligibleChain[i]!
    if (
      next.ownership.kind === 'self' &&
      next.after.turnId === turnId &&
      (!sessionId || !next.after.sessionId || sameSession(next.after.sessionId, sessionId))
    ) {
      batch.push(next)
    } else {
      break
    }
  }
  return batch
}

export async function formatUndoHistoryList(input: {
  displayPath: string
  eligibleChain: readonly ParsedFileAudit[]
  newerConflicting: readonly ParsedFileAudit[]
  live: LiveFileCheck
  botName?: string
  turnId?: string
}): Promise<string> {
  const defaultBatchCount = selectDefaultUndoBatch(input.eligibleChain, input.turnId).length
  const lines: string[] = [`Undoable changes for ${input.displayPath} (newest first):`]
  if (input.newerConflicting.length > 0) {
    const top = input.newerConflicting[0]!
    lines.push(
      `Warning: changed later at ${formatUndoClockTime(top.record.createdAt)} by ${describeConflictActor(top.ownership)}.`
    )
  } else {
    const diskDiff = detectLiveMismatch(input.eligibleChain[0]!, input.live)
    if (diskDiff) {
      lines.push(`Warning: ${diskDiff}.`)
    }
  }
  for (let i = 0; i < Math.min(input.eligibleChain.length, MAX_LIST_ROWS); i += 1) {
    const entry = input.eligibleChain[i]!
    const check = await tryLoadBeforeBytes(entry.before)
    const who =
      entry.ownership.kind === 'subordinate_delegation'
        ? `${entry.record.actorBotName || 'Subordinate'} (subordinate task)`
        : entry.record.actorBotName || input.botName || 'You'
    const when = formatUndoClockTime(entry.record.createdAt)
    const verb = describeAuditActionVerb(entry)
    const size =
      entry.after.op === 'delete'
        ? `was ${formatByteSize(entry.before.byteLength)}`
        : formatByteSize(entry.after.byteLength)
    const snapNote = check.ok
      ? entry.before.existed
        ? 'restores earlier file'
        : 'removes newly created file'
      : `no snapshot: ${check.reason}`
    const batchTag = i < defaultBatchCount ? ' [latest batch]' : ''
    lines.push(`${i + 1}. [${when}] ${who} — ${verb} (${size}; ${snapNote})${batchTag}`)
  }
  return lines.join('\n')
}

export function findPairedMovePeerAudit(
  inForce: readonly ParsedFileAudit[],
  targetAudit: ParsedFileAudit
): ParsedFileAudit | undefined {
  if (!targetAudit.after.movePeerPath || !targetAudit.after.callId) {
    return undefined
  }
  return inForce.find(
    (a) =>
      a.record.auditId !== targetAudit.record.auditId &&
      a.after.callId === targetAudit.after.callId &&
      sameNormalizedPath(a.canonicalPath, targetAudit.after.movePeerPath!) &&
      isEligibleOwnership(a.ownership)
  )
}
