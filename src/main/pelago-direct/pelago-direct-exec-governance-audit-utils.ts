// Pure truncation, secret-scrubbing, and undo-reason helpers for Pelago Direct execution governance.
import type { PelagoExecFileBeforeSnapshot } from '../../shared/ztc-bots/pelago-governance-contract'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export function boundWithTruncationMarker(text: string, maxLen: number): string {
  if (text.length <= maxLen) {
    return text
  }
  const omittedBytes = Buffer.byteLength(text.slice(maxLen), 'utf8')
  return `${text.slice(0, maxLen)}\n[TRUNCATED: +${omittedBytes} bytes omitted — inspect full request on Desktop]`
}

export function mergeGovernanceSecrets(
  vaultSecrets: readonly string[],
  extraSecrets?: readonly string[]
): readonly string[] {
  return [...new Set([...vaultSecrets, ...(extraSecrets ?? [])])]
}

const NO_UNDO_REASONS: Readonly<Record<string, string>> = {
  main_worktree: 'Main worktree change (irreversible)',
  not_seen_before: 'Changed without asking first (irreversible)',
  outside_workspace: 'Changed outside the employee folder (irreversible)',
  diff_mismatch: 'Diff did not match the live file (irreversible)',
  not_text: 'Non-text file changed without asking first (irreversible)',
  blob_write_failed: 'Backup snapshot could not be saved (irreversible)'
}

/** Why a file change in the record has no undo; null when it has one. */
export function noUndoReason(before: PelagoExecFileBeforeSnapshot | null): string | null {
  const mapped = before?.snapshotOmittedReason ? NO_UNDO_REASONS[before.snapshotOmittedReason] : undefined
  if (mapped) {
    return mapped
  }
  return before?.irreversible ? 'Snapshot exceeded 2 MB limit (irreversible)' : null
}

export function scrubGovernanceAuditValue(
  value: unknown,
  secrets: readonly string[],
  depth = 0
): unknown {
  if (depth > 4) {
    return undefined
  }
  if (typeof value === 'string') {
    return scrubDirectToolText(value, secrets).slice(0, 600)
  }
  if (Array.isArray(value)) {
    return value.slice(0, 60).map((item) => scrubGovernanceAuditValue(item, secrets, depth + 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubGovernanceAuditValue(v, secrets, depth + 1)
    }
    return out
  }
  return value
}
