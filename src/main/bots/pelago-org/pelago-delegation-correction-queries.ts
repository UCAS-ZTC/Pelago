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
  /** Only other words, before anybody had read the earlier ones. */
  isReworded?: boolean
  /** Asked about a change after it was handed in: an accepted task opens again, and it counts as no correction. */
  answersChange?: boolean
}

export type KeepLateReportInput = {
  delegationId: string
  /** The round it answers. */
  revision: number
  summary: string
  resultJson: string | null
  sessionId: string | null
  autoCaptured: boolean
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
    if (!current || !(current.status === 'submitted' || (input.answersChange && current.status === 'accepted'))) {
      return { outcome: 'not_submitted', delegation: current }
    }
    if (!current.autoCaptured && !input.isReworded && !input.answersChange && countReportCorrections(current) >= MAX_REPORT_CORRECTIONS) {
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
      ...(input.isReworded ? { isReworded: true as const } : {}),
      ...(input.answersChange ? { answersChange: true as const } : {}),
      ...(input.changeNote ? { changeNote: input.changeNote } : {})
    }
    // Whoever gave the task and was already told of this batch item hears of its correction once more.
    const isToldAgain = !input.answersChange && current.notifyPolicy === 'batch_all' && (current.batchNotifiedAt ?? null) === null
    const opensAgain = current.status === 'accepted' ? 1 : 0
    // Since when the task waits for somebody's word, and who was reminded of it, stays as it was: the lists and counts
    // on Home do not move. The host's own note was no report, so with the first real one the waiting begins.
    db.prepare(
      `UPDATE pelago_delegations SET
         status = 'submitted', auto_captured = 0, summary = ?, result_json = ?, revision_history_json = ?, settled_at = ?, last_activity_at = ?,
         interim_notified_revision = CASE WHEN ? THEN NULL ELSE interim_notified_revision END,
         review_watch_json = CASE WHEN auto_captured = 1 OR ? THEN NULL ELSE review_watch_json END,
         updated_at = CASE WHEN auto_captured = 1 OR ? THEN ? ELSE updated_at END
       WHERE delegation_id = ?`
    ).run(
      input.summary,
      input.resultJson,
      JSON.stringify([...(current.revisionHistory ?? []), replaced]),
      now,
      now,
      isToldAgain ? 1 : 0,
      opensAgain,
      opensAgain,
      now,
      input.delegationId
    )
    return { outcome: 'replaced', delegation: getDelegationRow(db, input.delegationId) }
  })
}

/** A note among the earlier rounds; the same words of the same chat are kept once. Nothing else of the task changes. */
export function keepLateReportRow(
  db: SyncDatabase,
  { delegationId, ...report }: KeepLateReportInput,
  now: number
): PelagoDelegationRecord | null {
  return runInWalTransaction(db, () => {
    const current = getDelegationRow(db, delegationId)
    const history = current?.revisionHistory ?? []
    const isKnown = history.some(
      (entry) =>
        entry.isTooLate === true &&
        entry.revision === report.revision &&
        (entry.sessionId ?? null) === report.sessionId &&
        // The last words of a turn add nothing to what it tried to hand in.
        (report.autoCaptured || entry.summary === report.summary)
    )
    if (!current || isKnown) {
      return current
    }
    const note: PelagoDelegationRevisionEntry = {
      ...report,
      status: 'submitted',
      feedback: null,
      settledAt: now,
      isTooLate: true
    }
    db.prepare('UPDATE pelago_delegations SET revision_history_json = ? WHERE delegation_id = ?').run(
      JSON.stringify([...history, note]),
      delegationId
    )
    return getDelegationRow(db, delegationId)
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
