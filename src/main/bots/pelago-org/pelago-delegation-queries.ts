// Delegation SQL query module extracted from PelagoOrgStore to keep each file focused and <300 lines.
import { randomUUID } from 'node:crypto'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { delegationRowToRecord } from './pelago-org-rows'
import { hasSubmittedReviewCandidatesRow } from './pelago-delegation-review-queries'
import {
  claimBatchNotificationForIdsRow,
  hasPendingBatchSettlementRow
} from './pelago-delegation-batch-queries'
import { hasPendingBatchInterimCandidatesRow } from './pelago-delegation-shared-files-queries'
import { hasOpenEmployeeTargetedQuestionsRow } from './pelago-delegation-question-queries'
import type { PelagoDelegationCreateInput, PelagoDelegationUpdatePatch } from './pelago-org-store'

export function createDelegationRow(
  db: SyncDatabase,
  input: PelagoDelegationCreateInput,
  now = Date.now()
): PelagoDelegationRecord {
  const delegationId = `D-${randomUUID().replaceAll('-', '').slice(0, 16)}`
  db.prepare(
    `INSERT INTO pelago_delegations (
       delegation_id, batch_id, expected_count, parent_delegation_id, issuer_bot_id, issuer_session_id,
       assignee_bot_id, assignee_session_id, title, body, acceptance_criteria,
       notify_policy, grant_scopes_json, status, auto_captured, depth, revision_count,
       max_revisions, timeout_ms, stall_notified_at, summary, result_json, last_error,
       feedback, routing_json, shared_files_json, last_activity_at, created_at, updated_at, settled_at, batch_notified_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'assigned', 0, ?, 0, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?, ?, ?, NULL, NULL)`
  ).run(
    delegationId,
    input.batchId ?? null,
    input.expectedCount ?? null,
    input.parentDelegationId ?? null,
    input.issuerBotId ?? null,
    input.issuerSessionId ?? null,
    input.assigneeBotId,
    input.assigneeSessionId ?? null,
    input.title,
    input.body,
    input.acceptanceCriteria ?? null,
    input.notifyPolicy ?? 'each',
    JSON.stringify(input.grantScopes ?? []),
    Math.max(1, input.depth ?? 1),
    Math.max(1, input.maxRevisions ?? 3),
    Math.max(60_000, input.timeoutMs ?? 1_800_000),
    input.routingJson ?? null,
    input.sharedFilesJson ?? null,
    now,
    now,
    now
  )
  return getDelegationRow(db, delegationId)!
}

export function getDelegationRow(
  db: SyncDatabase,
  delegationId: string
): PelagoDelegationRecord | null {
  const row = db
    .prepare('SELECT * FROM pelago_delegations WHERE delegation_id = ?')
    .get(delegationId)
  return row ? delegationRowToRecord(row) : null
}

/** Includes `'stalled'` so a subordinate/Lead recovering after a stall alert still auto-harvests cleanly. */
export function findActiveDelegationBySessionRow(
  db: SyncDatabase,
  sessionId: string
): PelagoDelegationRecord | null {
  const row = db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE assignee_session_id = ? AND status IN ('assigned', 'in_progress', 'rejected', 'stalled')
       ORDER BY updated_at DESC LIMIT 1`
    )
    .get(sessionId)
  return row ? delegationRowToRecord(row) : null
}

export function updateDelegationRow(
  db: SyncDatabase,
  delegationId: string,
  patch: PelagoDelegationUpdatePatch,
  now = Date.now(),
  expectedStatuses?: readonly PelagoDelegationStatus[]
): PelagoDelegationRecord | null {
  const current = getDelegationRow(db, delegationId)
  if (!current) {
    return null
  }
  if (expectedStatuses && !expectedStatuses.includes(current.status)) {
    return null
  }
  const casClause =
    expectedStatuses && expectedStatuses.length > 0
      ? ` AND status IN (${expectedStatuses.map(() => '?').join(', ')})`
      : ''
  const nextLastActivityAt = patch.lastActivityAt ?? now
  const nextWaitingPausedMs =
    patch.waitingPausedMs !== undefined
      ? patch.waitingPausedMs
      : nextLastActivityAt > current.lastActivityAt
        ? 0
        : (current.waitingPausedMs ?? 0)
  const result = db
    .prepare(
      `UPDATE pelago_delegations SET
         assignee_session_id = ?, status = ?, auto_captured = ?, revision_count = ?,
         stall_notified_at = ?, summary = ?, result_json = ?, last_error = ?, feedback = ?,
         routing_json = ?, revision_history_json = ?, review_watch_json = ?, shared_files_json = ?, shared_files_cleaned_at = ?, interim_notified_revision = ?, last_activity_at = ?, updated_at = ?, settled_at = ?, revision_started_at = ?, progress_note = ?, progress_updated_at = ?, waiting_paused_ms = ?, waiting_started_at = ?
       WHERE delegation_id = ?${casClause}`
    )
    .run(
      patch.assigneeSessionId !== undefined ? patch.assigneeSessionId : current.assigneeSessionId,
      patch.status ?? current.status,
      (patch.autoCaptured !== undefined ? patch.autoCaptured : current.autoCaptured) ? 1 : 0,
      patch.revisionCount ?? current.revisionCount,
      patch.stallNotifiedAt !== undefined ? patch.stallNotifiedAt : current.stallNotifiedAt,
      patch.summary !== undefined ? patch.summary : current.summary,
      patch.resultJson !== undefined ? patch.resultJson : current.resultJson,
      patch.lastError !== undefined ? patch.lastError : current.lastError,
      patch.feedback !== undefined ? patch.feedback : current.feedback,
      patch.routingJson !== undefined ? patch.routingJson : current.routing ? JSON.stringify(current.routing) : null,
      patch.revisionHistoryJson !== undefined ? patch.revisionHistoryJson : current.revisionHistory ? JSON.stringify(current.revisionHistory) : null,
      patch.reviewWatchJson !== undefined ? patch.reviewWatchJson : current.reviewWatch ? JSON.stringify(current.reviewWatch) : null,
      patch.sharedFilesJson !== undefined ? patch.sharedFilesJson : current.sharedFiles ? JSON.stringify(current.sharedFiles) : null,
      patch.sharedFilesCleanedAt !== undefined ? patch.sharedFilesCleanedAt : (current.sharedFilesCleanedAt ?? null),
      patch.interimNotifiedRevision !== undefined ? patch.interimNotifiedRevision : (current.interimNotifiedRevision ?? null),
      nextLastActivityAt,
      now,
      patch.settledAt !== undefined ? patch.settledAt : current.settledAt,
      patch.revisionStartedAt !== undefined
        ? patch.revisionStartedAt
        : (current.revisionStartedAt ?? null),
      patch.progressNote !== undefined ? patch.progressNote : (current.progressNote ?? null),
      patch.progressUpdatedAt !== undefined
        ? patch.progressUpdatedAt
        : (current.progressUpdatedAt ?? null),
      nextWaitingPausedMs,
      patch.waitingStartedAt !== undefined ? patch.waitingStartedAt : (current.waitingStartedAt ?? null),
      delegationId,
      ...(expectedStatuses ?? [])
    )
  return result.changes > 0 ? getDelegationRow(db, delegationId) : null
}

export function listDelegationRows(
  db: SyncDatabase,
  filter: {
    botId?: string
    batchId?: string
    parentDelegationId?: string
    activeOnly?: boolean
    limit?: number
  } = {}
): PelagoDelegationRecord[] {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (filter.botId) {
    clauses.push('(assignee_bot_id = ? OR issuer_bot_id = ?)'); params.push(filter.botId, filter.botId)
  }
  if (filter.batchId) { clauses.push('batch_id = ?'); params.push(filter.batchId) }
  if (filter.parentDelegationId) {
    clauses.push('parent_delegation_id = ?'); params.push(filter.parentDelegationId)
  }
  if (filter.activeOnly) {
    clauses.push("status IN ('assigned', 'in_progress', 'rejected', 'submitted', 'escalated', 'stalled', 'failed')")
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const cap = Math.max(1, Math.min(200, filter.limit ?? 80))
  return db.prepare(`SELECT * FROM pelago_delegations ${where} ORDER BY updated_at DESC LIMIT ?`).all(...params, cap).map(delegationRowToRecord)
}

/** Uncapped batch query scoped strictly to one issuer + parent delegation so large batches never truncate. */
export function listBatchDelegationsRow(
  db: SyncDatabase,
  scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null }
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE batch_id = ? AND issuer_bot_id IS ? AND parent_delegation_id IS ?
       ORDER BY created_at ASC`
    )
    .all(scope.batchId, scope.issuerBotId, scope.parentDelegationId)
    .map(delegationRowToRecord)
}

/** Atomically claims a batch barrier wake so concurrent sibling settlements fire `batch.completed` at most once. */
export function claimBatchNotificationRow(
  db: SyncDatabase,
  scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null; now?: number; delegationIds?: readonly string[] }
): boolean {
  return claimBatchNotificationForIdsRow(db, scope)
}

export function hasOpenChildDelegationsRow(db: SyncDatabase, parentDelegationId: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS hit FROM pelago_delegations
       WHERE parent_delegation_id = ? AND status IN ('assigned', 'in_progress', 'rejected')
       LIMIT 1`
    )
    .get(parentDelegationId)
  return Boolean(row)
}

export function hasSweepableDelegationsRow(db: SyncDatabase, now?: number): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS hit FROM pelago_delegations
       WHERE status IN ('assigned', 'in_progress', 'rejected') AND stall_notified_at IS NULL
       LIMIT 1`
    )
    .get()
  return (
    Boolean(row) ||
    hasSubmittedReviewCandidatesRow(db) ||
    hasPendingBatchInterimCandidatesRow(db) ||
    hasPendingBatchSettlementRow(db, now) ||
    hasOpenEmployeeTargetedQuestionsRow(db)
  )
}

export function touchDelegationActivityRow(
  db: SyncDatabase,
  delegationId: string,
  now = Date.now()
): void {
  db.prepare(
    `UPDATE pelago_delegations
     SET last_activity_at = ?, waiting_paused_ms = CASE WHEN waiting_started_at IS NULL THEN 0 ELSE waiting_paused_ms END
     WHERE delegation_id = ? AND status IN ('assigned', 'in_progress', 'rejected', 'stalled')`
  ).run(now, delegationId)
}

/** Grants active delegations a post-restart grace window so closing the app never causes false instant stalls. */
export function applyStartupGraceRow(
  db: SyncDatabase,
  now = Date.now(),
  graceMs = 120_000
): boolean {
  const changed = db
    .prepare(
      `UPDATE pelago_delegations
       SET last_activity_at = MAX(last_activity_at, ? - MAX(0, timeout_ms - ?))
       WHERE status IN ('assigned', 'in_progress', 'rejected') AND stall_notified_at IS NULL`
    )
    .run(now, graceMs)
  return changed.changes > 0 || hasSweepableDelegationsRow(db)
}

export function listStallCandidateRows(
  db: SyncDatabase,
  now = Date.now()
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE status IN ('assigned', 'in_progress', 'rejected')
         AND stall_notified_at IS NULL
         AND waiting_started_at IS NULL
         AND (? - last_activity_at - waiting_paused_ms) >= timeout_ms
       ORDER BY last_activity_at ASC LIMIT 30`
    )
    .all(now)
    .map(delegationRowToRecord)
}

/** Finds delegations referencing `artifactId` in `result_json` or executed in `sessionId`. */
export function findDelegationsForArtifactRow(
  db: SyncDatabase,
  artifactId: string,
  sessionId?: string | null
): PelagoDelegationRecord[] {
  const escaped = artifactId.replace(/[\\%_]/g, '\\$&')
  const likePattern = `%"${escaped}"%`
  const rows = sessionId
    ? db
        .prepare(
          `SELECT * FROM pelago_delegations
           WHERE (result_json LIKE ? ESCAPE '\\' OR assignee_session_id = ?)
           ORDER BY updated_at DESC LIMIT 40`
        )
        .all(likePattern, sessionId)
    : db
        .prepare(
          `SELECT * FROM pelago_delegations
           WHERE result_json LIKE ? ESCAPE '\\'
           ORDER BY updated_at DESC LIMIT 40`
        )
        .all(likePattern)
  return rows.map(delegationRowToRecord).filter((record) => {
    if (sessionId && record.assigneeSessionId === sessionId) { return true }
    if (!record.resultJson) { return false }
    try {
      const parsed: unknown = JSON.parse(record.resultJson)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { return false }
      const ids = (parsed as Record<string, unknown>).artifactIds
      return Array.isArray(ids) && ids.some((entry) => entry === artifactId)
    } catch { return false }
  })
}
