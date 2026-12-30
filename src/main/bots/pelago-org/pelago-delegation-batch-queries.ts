// SQLite batch settlement, unclaim, and incomplete-expected-count queries for Pelago delegations.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { runInWalTransaction } from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'

export type PelagoBatchScope = {
  batchId: string
  issuerBotId: string | null
  parentDelegationId: string | null
}

export type PelagoIncompleteExpectedBatchRow = PelagoBatchScope & {
  dispatchedCount: number
  expectedCount: number
  activeCount: number
  maxUpdatedAt: number
  maxTimeoutMs: number
}

/** An older batch nobody was told about is history: an update must not wake a manager over it. */
export const BATCH_NOTIFY_MAX_AGE_MS = 7 * 24 * 60 * 60_000

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** Atomically claims `batch_notified_at` only on the exact snapshot `delegationIds` (or full scope if omitted). */
export function claimBatchNotificationForIdsRow(
  db: SyncDatabase,
  scope: PelagoBatchScope & { now?: number; delegationIds?: readonly string[] }
): boolean {
  const now = scope.now ?? Date.now()
  const ids = scope.delegationIds?.filter(Boolean) ?? []
  return runInWalTransaction(db, () => {
    const already = db
      .prepare(
        `SELECT 1 AS hit FROM pelago_delegations
         WHERE batch_id = ? AND issuer_bot_id IS ? AND parent_delegation_id IS ? AND batch_notified_at IS NOT NULL
         LIMIT 1`
      )
      .get(scope.batchId, scope.issuerBotId, scope.parentDelegationId)
    if (already) {
      return false
    }
    if (ids.length > 0) {
      const placeholders = ids.map(() => '?').join(', ')
      const changed = db
        .prepare(
          `UPDATE pelago_delegations
           SET batch_notified_at = ?
           WHERE batch_id = ? AND issuer_bot_id IS ? AND parent_delegation_id IS ?
             AND batch_notified_at IS NULL
             AND delegation_id IN (${placeholders})`
        )
        .run(now, scope.batchId, scope.issuerBotId, scope.parentDelegationId, ...ids)
      return changed.changes > 0
    }
    const changed = db
      .prepare(
        `UPDATE pelago_delegations
         SET batch_notified_at = ?
         WHERE batch_id = ? AND issuer_bot_id IS ? AND parent_delegation_id IS ? AND batch_notified_at IS NULL`
      )
      .run(now, scope.batchId, scope.issuerBotId, scope.parentDelegationId)
    return changed.changes > 0
  })
}

/** Reverts `batch_notified_at` if delivering `Batch Complete` threw so retries/restarts recover cleanly. */
export function unclaimBatchNotificationRow(
  db: SyncDatabase,
  scope: PelagoBatchScope & { claimedAt: number }
): number {
  const res = db
    .prepare(
      `UPDATE pelago_delegations
       SET batch_notified_at = NULL
       WHERE batch_id = ? AND issuer_bot_id IS ? AND parent_delegation_id IS ? AND batch_notified_at = ?`
    )
    .run(scope.batchId, scope.issuerBotId, scope.parentDelegationId, scope.claimedAt)
  return Number(res.changes)
}

/** Lists distinct unnotified `batch_all` / `fail_fast_cancel` scopes that may need interim or final notification. */
export function listPendingBatchScopesRows(
  db: SyncDatabase,
  now = Date.now()
): PelagoBatchScope[] {
  const rows = db
    .prepare(
      `SELECT batch_id, issuer_bot_id, parent_delegation_id
       FROM pelago_delegations
       WHERE batch_id IS NOT NULL
         AND batch_notified_at IS NULL
         AND notify_policy IN ('batch_all', 'fail_fast_cancel')
       GROUP BY batch_id, issuer_bot_id, parent_delegation_id
       HAVING MAX(COALESCE(settled_at, updated_at)) >= ?
       ORDER BY MIN(updated_at) ASC
       LIMIT 60`
    )
    .all(now - BATCH_NOTIFY_MAX_AGE_MS)
  return rows.map((row) => ({
    batchId: String(row.batch_id),
    issuerBotId: optStr(row.issuer_bot_id),
    parentDelegationId: optStr(row.parent_delegation_id)
  }))
}

/** True when any unnotified batch is either ready to settle or awaiting missing `expected_count` dispatches. */
export function hasPendingBatchSettlementRow(db: SyncDatabase, now = Date.now()): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS hit
       FROM pelago_delegations
       WHERE batch_id IS NOT NULL
         AND batch_notified_at IS NULL
         AND notify_policy IN ('batch_all', 'fail_fast_cancel')
       GROUP BY batch_id, issuer_bot_id, parent_delegation_id
       HAVING MAX(COALESCE(settled_at, updated_at)) >= ?
          AND (SUM(CASE WHEN status IN ('assigned', 'in_progress', 'rejected') THEN 1 ELSE 0 END) = 0
               OR (MAX(expected_count) IS NOT NULL AND COUNT(*) < MAX(expected_count)))
       LIMIT 1`
    )
    .get(now - BATCH_NOTIFY_MAX_AGE_MS)
  return Boolean(row)
}

/** Lists unnotified expected-count batches where fewer tasks were dispatched than `expected_count`. */
export function listIncompleteExpectedBatchesRows(
  db: SyncDatabase,
  issuerBotId?: string,
  now = Date.now()
): PelagoIncompleteExpectedBatchRow[] {
  const issuerClause = issuerBotId ? 'AND issuer_bot_id = ?' : ''
  const oldest = now - BATCH_NOTIFY_MAX_AGE_MS
  const params = issuerBotId ? [issuerBotId, oldest] : [oldest]
  const rows = db
    .prepare(
      `SELECT
         batch_id,
         issuer_bot_id,
         parent_delegation_id,
         COUNT(*) AS dispatched_count,
         MAX(expected_count) AS expected_count,
         SUM(CASE WHEN status IN ('assigned', 'in_progress', 'rejected') THEN 1 ELSE 0 END) AS active_count,
         MAX(COALESCE(settled_at, updated_at)) AS max_updated_at,
         MAX(timeout_ms) AS max_timeout_ms
       FROM pelago_delegations
       WHERE batch_id IS NOT NULL
         AND batch_notified_at IS NULL
         AND notify_policy IN ('batch_all', 'fail_fast_cancel')
         AND expected_count IS NOT NULL
         ${issuerClause}
       GROUP BY batch_id, issuer_bot_id, parent_delegation_id
       HAVING COUNT(*) < MAX(expected_count)
          AND MAX(COALESCE(settled_at, updated_at)) >= ?
       ORDER BY MIN(created_at) ASC
       LIMIT 40`
    )
    .all(...params)
  return rows.map((row) => ({
    batchId: String(row.batch_id),
    issuerBotId: optStr(row.issuer_bot_id),
    parentDelegationId: optStr(row.parent_delegation_id),
    dispatchedCount: Number(row.dispatched_count),
    expectedCount: Number(row.expected_count),
    activeCount: Number(row.active_count),
    maxUpdatedAt: Number(row.max_updated_at),
    maxTimeoutMs: Number(row.max_timeout_ms)
  }))
}

/** Helper type guard checking whether any sibling already triggered fail-fast abort. */
export function isFailFastAbortedSiblings(siblings: readonly PelagoDelegationRecord[]): boolean {
  return (
    siblings.some((item) => item.notifyPolicy === 'fail_fast_cancel') &&
    siblings.some((item) => item.status === 'failed' || item.status === 'escalated')
  )
}
