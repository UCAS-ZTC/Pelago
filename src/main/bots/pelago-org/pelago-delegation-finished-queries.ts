// Completion-time indexed SQLite queries and artifact-linkage checks for Briefing Home delegations.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationAsksOwner } from '../../../shared/ztc-bots/pelago-owner-attention'
import type SyncDatabase from '../../sqlite/sync-database'
import { taskReader } from './pelago-delegation-dealt-with'
import { wasClosedWhileBlocked } from './pelago-delegation-work-time'
import { delegationRowToRecord } from './pelago-org-rows'

export const PELAGO_DELEGATION_FINISHED_INDEX_SQL = `
CREATE INDEX IF NOT EXISTS idx_pelago_del_finished_at
  ON pelago_delegations (COALESCE(settled_at, updated_at) DESC, delegation_id DESC);
`

/** Read before patrols that report "nothing to do" are left out. */
const MAX_SUBMITTED_READ = 200

export type PelagoBriefingDelegationsFilter = {
  sinceMs: number
  untilMs: number
  limit?: number
  artifactIds?: readonly string[]
  taskIds?: readonly string[]
  sessionIds?: readonly string[]
}

export type PelagoBriefingDelegationsResult = {
  items: PelagoDelegationRecord[]
  doneCount: number
  failedCount: number
  linkedArtifactIds: string[]
  linkedTaskIds: string[]
  linkedSessionIds: string[]
}

export function ensureDelegationFinishedIndex(db: SyncDatabase): void {
  db.exec(PELAGO_DELEGATION_FINISHED_INDEX_SQL)
}

function uniqueNonEmpty(values: readonly string[] | undefined, max = 250): string[] {
  if (!values || values.length === 0) {
    return []
  }
  const seen = new Set<string>()
  for (const raw of values) {
    const trimmed = raw.trim()
    if (trimmed) {
      seen.add(trimmed)
      if (seen.size >= max) {
        break
      }
    }
  }
  return [...seen]
}

function resultJsonContainsArtifactId(raw: unknown, artifactId: string): boolean {
  if (typeof raw !== 'string' || !raw) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return false
    }
    const ids = (parsed as Record<string, unknown>).artifactIds
    return Array.isArray(ids) && ids.some((entry) => entry === artifactId)
  } catch {
    return false
  }
}

export function queryBriefingFinishedDelegationsRow(
  db: SyncDatabase,
  filter: PelagoBriefingDelegationsFilter
): PelagoBriefingDelegationsResult {
  const limit = Math.max(1, Math.min(200, Math.floor(filter.limit ?? 25)))
  const baseWhere = `
    COALESCE(settled_at, updated_at) >= ?
    AND COALESCE(settled_at, updated_at) <= ?
    AND +status IN ('accepted', 'failed', 'rejected')
    AND (status != 'rejected' OR settled_at IS NOT NULL)
  `

  const newest = (where: string, count: number): PelagoDelegationRecord[] =>
    db
      .prepare(
        `SELECT * FROM pelago_delegations
         WHERE ${where}
         ORDER BY COALESCE(settled_at, updated_at) DESC, delegation_id DESC
         LIMIT ?`
      )
      .all(filter.sinceMs, filter.untilMs, count)
      .map(taskReader(db))
  // A result handed in to the owner is news as well, though not finished before they accept it. Read apart, so that
  // neither list takes the other's room.
  const waiting = newest(
    `COALESCE(settled_at, updated_at) >= ?
     AND COALESCE(settled_at, updated_at) <= ?
     AND +status = 'submitted' AND issuer_bot_id IS NULL`,
    MAX_SUBMITTED_READ
  )
    .filter((task) => delegationAsksOwner(task, filter.untilMs))
    .slice(0, limit)
  const items = [...waiting, ...newest(baseWhere, limit)]

  const countsRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'accepted' THEN 1 ELSE 0 END), 0) AS done_count,
         COALESCE(SUM(CASE WHEN status = 'failed' OR (status = 'rejected' AND settled_at IS NOT NULL) THEN 1 ELSE 0 END), 0) AS failed_count
       FROM pelago_delegations
       WHERE ${baseWhere}`
    )
    .get(filter.sinceMs, filter.untilMs)
  // Counted as the list shows them: closed after the employee was blocked is no finished work.
  const closedBlocked = db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE ${baseWhere}
         AND +status = 'accepted' AND TRIM(COALESCE(last_error, '')) <> '' AND TRIM(COALESCE(summary, '')) = ''`
    )
    .all(filter.sinceMs, filter.untilMs)
    .filter((row) => wasClosedWhileBlocked(delegationRowToRecord(row))).length

  const taskIds = uniqueNonEmpty(filter.taskIds)
  const linkedTaskIds =
    taskIds.length > 0
      ? db
          .prepare(
            `SELECT delegation_id FROM pelago_delegations
             WHERE delegation_id IN (${taskIds.map(() => '?').join(', ')})`
          )
          .all(...taskIds)
          .map((row) => String(row.delegation_id))
      : []

  const sessionIds = uniqueNonEmpty(filter.sessionIds)
  const linkedSessionIds =
    sessionIds.length > 0
      ? db
          .prepare(
            `SELECT DISTINCT assignee_session_id FROM pelago_delegations
             WHERE assignee_session_id IN (${sessionIds.map(() => '?').join(', ')})`
          )
          .all(...sessionIds)
          .map((row) => String(row.assignee_session_id))
      : []

  const artifactIds = uniqueNonEmpty(filter.artifactIds)
  const linkedArtifactIds: string[] = []
  if (artifactIds.length > 0) {
    const stmt = db.prepare(
      `SELECT result_json FROM pelago_delegations
       WHERE result_json IS NOT NULL AND result_json LIKE ? ESCAPE '\\'
       LIMIT 20`
    )
    for (const artifactId of artifactIds) {
      const escaped = artifactId.replace(/[\\%_]/g, '\\$&')
      const rows = stmt.all(`%"${escaped}"%`)
      if (rows.some((row) => resultJsonContainsArtifactId(row.result_json, artifactId))) {
        linkedArtifactIds.push(artifactId)
      }
    }
  }

  return {
    items,
    doneCount: Number(countsRow?.done_count ?? 0) - closedBlocked,
    failedCount: Number(countsRow?.failed_count ?? 0) + closedBlocked,
    linkedArtifactIds,
    linkedTaskIds,
    linkedSessionIds
  }
}
