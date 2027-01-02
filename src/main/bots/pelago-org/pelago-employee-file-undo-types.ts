// Shared types, snapshot decoders, path comparison, and human-readable formatters for employee file undo.
import { resolve } from 'node:path'
import { toCurrentPelagoPath } from '../../data-places/data-places-in-force'
import type {
  PelagoExecFileAfterSnapshot,
  PelagoExecFileBeforeSnapshot,
  PelagoGovernanceAuditRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

export type EmployeeFileUndoInput = {
  sessionId: string
  turnId?: string
  botId: string
  botName?: string
  rawPath: string
  launchDirectory: string
  writableAllowedDirs?: readonly string[]
  steps?: number
  list?: boolean
  /** Brings back what the latest undo in this chat took away. */
  redo?: boolean
  evenIfChanged?: boolean
  invokedViaEmployeeCli?: boolean
}

export type EmployeeFileUndoResult = {
  text: string
  isError: boolean
}

export type AuditOwnership =
  | { kind: 'self' }
  | { kind: 'subordinate_delegation'; rootDelegationId: string }
  | { kind: 'other_chat' }
  | { kind: 'other_bot'; actorName: string }
  | { kind: 'owner' }

export type ParsedFileAudit = {
  record: PelagoGovernanceAuditRecord
  before: PelagoExecFileBeforeSnapshot
  after: PelagoExecFileAfterSnapshot
  canonicalPath: string
  ownership: AuditOwnership
}

export function normalizeAuditPath(rawPath: string): string {
  return resolve(windowsFsPath(rawPath))
}

export function sameNormalizedPath(a: string, b: string, caseInsensitive = process.platform === 'win32' || process.platform === 'darwin'): boolean {
  const na = normalizeAuditPath(a)
  const nb = normalizeAuditPath(b)
  return caseInsensitive ? na.toLowerCase() === nb.toLowerCase() : na === nb
}

function parseJsonObj(raw: string | null): Record<string, unknown> | null {
  if (!raw || raw.length > 1_000_000) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** Records are never rewritten, so a path from before a move is led to its present place here. */
export const atCurrentPlace = (snapshot: Record<string, unknown>): Record<string, unknown> =>
  typeof snapshot.path === 'string'
    ? { ...snapshot, path: toCurrentPelagoPath(snapshot.path) }
    : snapshot

export function decodeFileAuditSnapshots(
  record: PelagoGovernanceAuditRecord
): { before: PelagoExecFileBeforeSnapshot; after: PelagoExecFileAfterSnapshot; canonicalPath: string } | null {
  if (record.action !== 'exec.file_write' && record.action !== 'exec.file_delete') {
    return null
  }
  const rawBefore = parseJsonObj(record.beforeJson)
  const rawAfter = parseJsonObj(record.afterJson)
  if (
    !rawBefore ||
    rawBefore.kind !== 'exec_file_before' ||
    typeof rawBefore.path !== 'string' ||
    !rawAfter ||
    rawAfter.kind !== 'exec_file_after'
  ) {
    return null
  }
  const before = atCurrentPlace(rawBefore) as unknown as PelagoExecFileBeforeSnapshot
  const after = atCurrentPlace(rawAfter) as unknown as PelagoExecFileAfterSnapshot
  const canonicalPath = normalizeAuditPath(typeof after.path === 'string' && after.path ? after.path : before.path)
  return { before, after, canonicalPath }
}

/** Local 24-hour HH:MM clock label (or YYYY-MM-DD HH:MM when on a different day). */
export function formatUndoClockTime(ms: number, nowMs = Date.now()): string {
  const d = new Date(ms)
  const now = new Date(nowMs)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) {
    return `${hh}:${mm}`
  }
  const yyyy = d.getFullYear()
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mo}-${dd} ${hh}:${mm}`
}

export function formatShortClock(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '0 B'
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function describeSnapshotUnavailableReason(
  before: PelagoExecFileBeforeSnapshot,
  blobMissing = false
): string {
  if (blobMissing) {
    return 'the saved snapshot was cleaned up or expired under the 1 GB snapshot storage limit'
  }
  switch (before.snapshotOmittedReason) {
    case 'exceeds_max_bytes':
      return 'the file exceeded the 100 MB snapshot size limit, so no backup copy was saved'
    case 'main_worktree':
      return 'changes inside a main repository folder are not snapshotted for automatic undo'
    case 'outside_workspace':
      return 'the file was outside authorized employee folders when changed'
    case 'not_seen_before':
      return 'the earlier content was not captured before this change'
    case 'diff_mismatch':
      return 'the recorded change did not match the file on disk'
    case 'not_text':
      return 'this non-text file was changed without capturing a pre-edit snapshot'
    case 'blob_write_failed':
      return 'the snapshot could not be written to disk before the change'
    default:
      return before.irreversible
        ? 'no pre-change snapshot was recorded for this edit'
        : 'the saved snapshot is missing or unreadable on disk'
  }
}

export function describeAuditActionVerb(audit: ParsedFileAudit): string {
  if (audit.after.isUndo) {
    return audit.after.op === 'delete' ? 'Removed via undo' : 'Restored via undo'
  }
  if (audit.after.isObserved) {
    return 'Changed while a command ran'
  }
  switch (audit.after.op) {
    case 'create':
      return 'Created'
    case 'delete':
      return 'Deleted'
    case 'edit':
      return 'Edited'
    default:
      return 'Updated'
  }
}

export function describeConflictActor(ownership: AuditOwnership): string {
  switch (ownership.kind) {
    case 'other_bot':
      return ownership.actorName
    case 'other_chat':
      return 'another chat'
    case 'owner':
      return 'the owner'
    default:
      return 'another change'
  }
}

export function overrideFlagHint(invokedViaEmployeeCli?: boolean): string {
  return invokedViaEmployeeCli ? '--even-if-changed' : 'even_if_changed: true'
}

export function redoFlagHint(invokedViaEmployeeCli?: boolean): string {
  return invokedViaEmployeeCli ? '--redo' : 'redo: true'
}

export function stepsFlagHint(steps: number, invokedViaEmployeeCli?: boolean): string {
  return invokedViaEmployeeCli ? `--steps ${steps}` : `steps: ${steps}`
}
