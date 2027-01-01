// Which task builds on which: the later one waits, and starts with the result of the earlier one.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { runInWalTransaction } from '../../sqlite/open-wal-database'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_task_after (
  delegation_id TEXT NOT NULL,
  after_id TEXT NOT NULL,
  PRIMARY KEY (delegation_id, after_id)
);
CREATE INDEX IF NOT EXISTS idx_pelago_task_after ON pelago_task_after (after_id);
`

export function ensureTaskAfterMigrations(conn: SyncDatabase): void {
  conn.exec(SCHEMA)
}

/** The tasks it builds on join its batch, so that whoever handed them out hears of all of them together. */
export function saveTaskAfterRows(
  db: SyncDatabase,
  delegationId: string,
  afterIds: readonly string[],
  batchId: string,
  now: number
): void {
  runInWalTransaction(db, () => {
    db.prepare(
      'DELETE FROM pelago_task_after WHERE delegation_id NOT IN (SELECT delegation_id FROM pelago_delegations)'
    ).run()
    for (const afterId of afterIds) {
      db.prepare('INSERT OR IGNORE INTO pelago_task_after (delegation_id, after_id) VALUES (?, ?)').run(
        delegationId,
        afterId
      )
      db.prepare(
        `UPDATE pelago_delegations
         SET batch_id = COALESCE(batch_id, ?),
             notify_policy = CASE WHEN notify_policy = 'each' THEN 'batch_all' ELSE notify_policy END,
             updated_at = ?
         WHERE delegation_id = ? AND status IN ('assigned', 'in_progress', 'rejected', 'stalled')`
      ).run(batchId, now, afterId)
    }
  })
}

const idsOf = (rows: readonly unknown[], key: string): string[] =>
  rows.map((row) => String((row as Record<string, unknown>)[key]))

export function listTasksBeforeRows(db: SyncDatabase, delegationId: string): string[] {
  return idsOf(
    db.prepare('SELECT after_id FROM pelago_task_after WHERE delegation_id = ? ORDER BY rowid').all(delegationId),
    'after_id'
  )
}

export function listTasksAfterRows(
  db: SyncDatabase,
  delegationId: string,
  decode: (row: Record<string, unknown>) => PelagoDelegationRecord
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT d.* FROM pelago_delegations d JOIN pelago_task_after a ON a.delegation_id = d.delegation_id
       WHERE a.after_id = ? ORDER BY d.created_at, d.rowid LIMIT 50`
    )
    .all(delegationId)
    .map((row) => decode(row as Record<string, unknown>))
}

/** Whom each waiting task waits for. */
export function listTaskWaitRows(db: SyncDatabase): { delegationId: string; botId: string }[] {
  return db
    .prepare(
      `SELECT a.delegation_id, e.assignee_bot_id FROM pelago_task_after a
       JOIN pelago_delegations d ON d.delegation_id = a.delegation_id
       JOIN pelago_delegations e ON e.delegation_id = a.after_id
       WHERE d.status = 'assigned' AND d.assignee_session_id IS NULL AND e.status NOT IN ('submitted', 'accepted')
       LIMIT 200`
    )
    .all()
    .map((row) => ({ delegationId: String(row.delegation_id), botId: String(row.assignee_bot_id) }))
}

/** Handed out, and not begun because something has to be done first. */
export function listWaitingTaskRows(
  db: SyncDatabase,
  decode: (row: Record<string, unknown>) => PelagoDelegationRecord
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE status = 'assigned' AND assignee_session_id IS NULL
         AND delegation_id IN (SELECT delegation_id FROM pelago_task_after)
       ORDER BY created_at, rowid LIMIT 100`
    )
    .all()
    .map((row) => decode(row as Record<string, unknown>))
}
