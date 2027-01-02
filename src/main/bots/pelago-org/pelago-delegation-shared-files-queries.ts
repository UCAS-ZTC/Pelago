// SQLite queries & row decoders for delegation shared reference files and batch interim review state.
import type {
  PelagoDelegationRecord,
  PelagoDelegationSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { hasTableColumn, runInWalTransaction } from '../../sqlite/open-wal-database'
import { writeSqliteWriteFloor } from '../../sqlite/sqlite-schema-write-floor'
import type SyncDatabase from '../../sqlite/sync-database'
import { silenceOldSubmittedReviews } from './pelago-delegation-review-queries'

const DELEGATION_COLUMN_MIGRATIONS: readonly [string, string][] = [
  ['batch_notified_at', 'ALTER TABLE pelago_delegations ADD COLUMN batch_notified_at INTEGER'],
  ['revision_started_at', 'ALTER TABLE pelago_delegations ADD COLUMN revision_started_at INTEGER'],
  ['expected_count', 'ALTER TABLE pelago_delegations ADD COLUMN expected_count INTEGER'],
  ['routing_json', 'ALTER TABLE pelago_delegations ADD COLUMN routing_json TEXT'],
  ['revision_history_json', 'ALTER TABLE pelago_delegations ADD COLUMN revision_history_json TEXT'],
  ['review_watch_json', 'ALTER TABLE pelago_delegations ADD COLUMN review_watch_json TEXT'],
  ['shared_files_json', 'ALTER TABLE pelago_delegations ADD COLUMN shared_files_json TEXT'],
  ['shared_files_cleaned_at', 'ALTER TABLE pelago_delegations ADD COLUMN shared_files_cleaned_at INTEGER'],
  ['interim_notified_revision', 'ALTER TABLE pelago_delegations ADD COLUMN interim_notified_revision INTEGER']
]

/** Applies additive delegation column migrations and records the SQLite schema write floor. */
export function ensurePelagoDelegationColumnMigrations(conn: SyncDatabase, writeFloor: number): void {
  const knewReviewReminders = hasTableColumn(conn, 'pelago_delegations', 'review_watch_json')
  for (const [col, sql] of DELEGATION_COLUMN_MIGRATIONS) {
    if (!hasTableColumn(conn, 'pelago_delegations', col)) {
      conn.exec(sql)
    }
  }
  if (!knewReviewReminders) {
    silenceOldSubmittedReviews(conn)
  }
  writeSqliteWriteFloor(conn, writeFloor)
}

function optNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function parseDelegationSharedFiles(raw: unknown): PelagoDelegationSharedFile[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return undefined
    }
    const out: PelagoDelegationSharedFile[] = []
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        continue
      }
      const obj = entry as Record<string, unknown>
      if (
        typeof obj.name !== 'string' ||
        !obj.name.trim() ||
        typeof obj.path !== 'string' ||
        !obj.path.trim() ||
        typeof obj.sizeBytes !== 'number' ||
        !Number.isFinite(obj.sizeBytes) ||
        obj.sizeBytes < 0
      ) {
        continue
      }
      out.push({
        name: obj.name.trim(),
        path: obj.path.trim(),
        sizeBytes: Math.floor(obj.sizeBytes),
        ...(typeof obj.sourceName === 'string' && obj.sourceName.trim()
          ? { sourceName: obj.sourceName.trim() }
          : {}),
        ...(typeof obj.sourcePath === 'string' && obj.sourcePath.trim()
          ? { sourcePath: obj.sourcePath.trim() }
          : {})
      })
    }
    return out.length > 0 ? out : undefined
  } catch {
    return undefined
  }
}

export function parseDelegationExtraRowFields(
  row: Record<string, unknown>
): Pick<
  PelagoDelegationRecord,
  | 'sharedFiles'
  | 'sharedFilesCleanedAt'
  | 'interimNotifiedRevision'
  | 'progressNote'
  | 'progressUpdatedAt'
  | 'waitingPausedMs'
  | 'waitingStartedAt'
> {
  const sharedFiles = parseDelegationSharedFiles(row.shared_files_json)
  const rawProgress = typeof row.progress_note === 'string' && row.progress_note.length > 0 ? row.progress_note : null
  const waitingPausedMs =
    typeof row.waiting_paused_ms === 'number' && Number.isFinite(row.waiting_paused_ms) && row.waiting_paused_ms > 0
      ? row.waiting_paused_ms
      : 0
  const waitingStartedAt = optNum(row.waiting_started_at)
  return {
    ...(sharedFiles ? { sharedFiles } : {}),
    sharedFilesCleanedAt: optNum(row.shared_files_cleaned_at),
    interimNotifiedRevision: optNum(row.interim_notified_revision),
    ...(rawProgress !== null ? { progressNote: rawProgress } : {}),
    ...(optNum(row.progress_updated_at) !== null ? { progressUpdatedAt: optNum(row.progress_updated_at) } : {}),
    ...(waitingPausedMs > 0 ? { waitingPausedMs } : {}),
    ...(waitingStartedAt !== null ? { waitingStartedAt } : {})
  }
}

export function listExpiredSharedFilesCandidateRows(
  db: SyncDatabase,
  cutoffMs: number,
  decode: (row: Record<string, unknown>) => PelagoDelegationRecord
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE (
           status IN ('accepted', 'canceled')
           OR (status IN ('failed', 'escalated') AND settled_at IS NOT NULL)
         )
         AND shared_files_json IS NOT NULL
         AND shared_files_cleaned_at IS NULL
         AND COALESCE(settled_at, updated_at) <= ?
       ORDER BY COALESCE(settled_at, updated_at) ASC
       LIMIT 30`
    )
    .all(cutoffMs)
    .map(decode)
}

export function markSharedFilesCleanedRow(
  db: SyncDatabase,
  delegationId: string,
  now = Date.now()
): boolean {
  const res = db
    .prepare(
      `UPDATE pelago_delegations
       SET shared_files_cleaned_at = ?
       WHERE delegation_id = ? AND shared_files_cleaned_at IS NULL`
    )
    .run(now, delegationId)
  return res.changes > 0
}

const PENDING_BATCH_INTERIM_WHERE = `
  status = 'submitted'
  AND notify_policy = 'batch_all'
  AND batch_id IS NOT NULL
  AND issuer_bot_id IS NOT NULL
  AND batch_notified_at IS NULL
  AND (interim_notified_revision IS NULL OR interim_notified_revision < revision_count)
  AND delegation_id NOT IN (SELECT after_id FROM pelago_task_after)
`

export function hasPendingBatchInterimCandidatesRow(db: SyncDatabase): boolean {
  const row = db
    .prepare(`SELECT 1 AS hit FROM pelago_delegations WHERE ${PENDING_BATCH_INTERIM_WHERE} LIMIT 1`)
    .get()
  return Boolean(row)
}

export function listPendingBatchInterimCandidateRows(
  db: SyncDatabase,
  decode: (row: Record<string, unknown>) => PelagoDelegationRecord
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE ${PENDING_BATCH_INTERIM_WHERE}
       ORDER BY COALESCE(settled_at, updated_at) ASC
       LIMIT 60`
    )
    .all()
    .map(decode)
}

export type BatchInterimClaimItem = {
  delegationId: string
  revisionCount: number
  previousInterimRevision?: number | null
}

/** Atomically marks `interim_notified_revision = revision_count` on submitted `batch_all` rows to prevent duplicate wakes. */
export function claimBatchInterimNotificationsRow(
  db: SyncDatabase,
  items: readonly BatchInterimClaimItem[]
): string[] {
  if (items.length === 0) {
    return []
  }
  return runInWalTransaction(db, () => {
    const stmt = db.prepare(
      `UPDATE pelago_delegations
       SET interim_notified_revision = ?
       WHERE delegation_id = ?
         AND status = 'submitted'
         AND notify_policy = 'batch_all'
         AND batch_notified_at IS NULL
         AND revision_count = ?
         AND (interim_notified_revision IS NULL OR interim_notified_revision < ?)`
    )
    const claimed: string[] = []
    for (const item of items) {
      const res = stmt.run(
        item.revisionCount,
        item.delegationId,
        item.revisionCount,
        item.revisionCount
      )
      if (res.changes > 0) {
        claimed.push(item.delegationId)
      }
    }
    return claimed
  })
}

/** Restores `interim_notified_revision` if wake delivery threw so the pending interim review is not lost. */
export function unclaimBatchInterimNotificationsRow(
  db: SyncDatabase,
  items: readonly BatchInterimClaimItem[]
): number {
  if (items.length === 0) {
    return 0
  }
  return runInWalTransaction(db, () => {
    const stmt = db.prepare(
      `UPDATE pelago_delegations
       SET interim_notified_revision = ?
       WHERE delegation_id = ?
         AND status = 'submitted'
         AND revision_count = ?
         AND interim_notified_revision = ?`
    )
    let reverted = 0
    for (const item of items) {
      const res = stmt.run(
        item.previousInterimRevision ?? null,
        item.delegationId,
        item.revisionCount,
        item.revisionCount
      )
      reverted += Number(res.changes)
    }
    return reverted
  })
}

/** True when a parent delegation owns an incomplete child batch still awaiting more expected dispatches. */
/** A batch below it that the manager has not been told the end of: parts are still to be handed out, or the message
 *  that all are in is about to open their next turn. The last part came in while the chief looked at the others, and
 *  the end of that turn was taken for the end of the whole order. */
export function hasPendingExpectedBatchChildrenRow(
  db: SyncDatabase,
  parentDelegationId: string
): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS hit
       FROM pelago_delegations
       WHERE parent_delegation_id = ?
         AND batch_id IS NOT NULL
         AND notify_policy IN ('batch_all', 'fail_fast_cancel')
         AND batch_notified_at IS NULL
       LIMIT 1`
    )
    .get(parentDelegationId)
  return Boolean(row)
}
