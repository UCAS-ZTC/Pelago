// Replaces a handed-in report with a corrected one, and lets a change apply only to the report it was made for.
import type {
  PelagoDelegationRecord,
  PelagoDelegationRevisionEntry,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  countReportCorrections,
  delegationReportVersion,
  MAX_REPORT_CORRECTIONS
} from '../../../shared/ztc-bots/pelago-delegation-correction'
import { runInWalTransaction } from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
import { getDelegationRow, updateDelegationRow } from './pelago-delegation-queries'
import type { PelagoDelegationUpdatePatch } from './pelago-org-store-types'

export type ReplaceSubmittedReportInput = {
  delegationId: string
  summary: string
  resultJson: string | null
  changeNote: string | null
}

export type ReplaceSubmittedReportResult = {
  outcome: 'replaced' | 'not_submitted' | 'too_many'
  /** The task as it stands afterwards. */
  delegation: PelagoDelegationRecord | null
}

/**
 * The earlier report goes into the history and the new one takes its place, in one transaction: of two corrections at
 * the same moment both are kept, and one that meets an acceptance changes nothing.
 */
export function replaceSubmittedReportRow(
  db: SyncDatabase,
  input: ReplaceSubmittedReportInput,
  now: number
): ReplaceSubmittedReportResult {
  return runInWalTransaction(db, () => {
    const current = getDelegationRow(db, input.delegationId)
    if (current?.status !== 'submitted') {
      return { outcome: 'not_submitted', delegation: current }
    }
    if (!current.autoCaptured && countReportCorrections(current) >= MAX_REPORT_CORRECTIONS) {
      return { outcome: 'too_many', delegation: current }
    }
    const replaced: PelagoDelegationRevisionEntry = {
      revision: current.revisionCount,
      status: current.status,
      summary: current.summary,
      ...(current.resultJson ? { resultJson: current.resultJson } : {}),
      autoCaptured: current.autoCaptured,
      feedback: null,
      ...(current.assigneeSessionId ? { sessionId: current.assigneeSessionId } : {}),
      settledAt: current.settledAt,
      correctedAt: now,
      ...(input.changeNote ? { changeNote: input.changeNote } : {})
    }
    // Whoever gave the task and was already told of this batch item hears of its correction once more.
    const isToldAgain = current.notifyPolicy === 'batch_all' && (current.batchNotifiedAt ?? null) === null
    // Since when the task waits for somebody's word, and who was reminded of it, stays as it was: the lists and counts
    // on Home do not move. The host's own note was no report, so with the first real one the waiting begins.
    db.prepare(
      `UPDATE pelago_delegations SET
         auto_captured = 0, summary = ?, result_json = ?, revision_history_json = ?, settled_at = ?, last_activity_at = ?,
         interim_notified_revision = CASE WHEN ? THEN NULL ELSE interim_notified_revision END,
         review_watch_json = CASE WHEN auto_captured = 1 THEN NULL ELSE review_watch_json END,
         updated_at = CASE WHEN auto_captured = 1 THEN ? ELSE updated_at END
       WHERE delegation_id = ?`
    ).run(
      input.summary,
      input.resultJson,
      JSON.stringify([...(current.revisionHistory ?? []), replaced]),
      now,
      now,
      isToldAgain ? 1 : 0,
      now,
      input.delegationId
    )
    return { outcome: 'replaced', delegation: getDelegationRow(db, input.delegationId) }
  })
}

/** Null when another report stands there than the one the change was made for. */
export function updateDelegationAtReportVersionRow(
  db: SyncDatabase,
  delegationId: string,
  patch: PelagoDelegationUpdatePatch,
  now: number,
  expectedStatuses: readonly PelagoDelegationStatus[] | undefined,
  reportVersion: number
): PelagoDelegationRecord | null {
  return runInWalTransaction(db, () => {
    const current = getDelegationRow(db, delegationId)
    return current && delegationReportVersion(current) === reportVersion
      ? updateDelegationRow(db, delegationId, patch, now, expectedStatuses)
      : null
  })
}
