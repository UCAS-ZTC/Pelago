// Keyset-paginated workflow run query sorted by (created_at DESC, run_id DESC) for unified run history.
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { runRowToRecord } from './pelago-pipelines-schema'

export type PelagoPipelineRunsKeysetFilter = {
  sinceMs?: number
  untilMs?: number
  beforeTime?: number
  beforeId?: string
  limit?: number
}

export function selectPipelineRunsKeyset(
  db: SyncDatabase,
  filter: PelagoPipelineRunsKeysetFilter = {}
): PelagoPipelineRun[] {
  const clauses: string[] = []
  const params: (string | number)[] = []
  if (typeof filter.sinceMs === 'number') {
    clauses.push('created_at >= ?')
    params.push(filter.sinceMs)
  }
  if (typeof filter.untilMs === 'number') {
    clauses.push('created_at <= ?')
    params.push(filter.untilMs)
  }
  if (typeof filter.beforeTime === 'number' && typeof filter.beforeId === 'string') {
    clauses.push('(created_at < ? OR (created_at = ? AND run_id < ?))')
    params.push(filter.beforeTime, filter.beforeTime, filter.beforeId)
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const limit = Math.max(1, Math.min(500, filter.limit ?? 100))
  return db
    .prepare(
      `SELECT * FROM pipeline_runs ${where}
       ORDER BY created_at DESC, run_id DESC
       LIMIT ?`
    )
    .all(...params, limit)
    .map(runRowToRecord)
}
