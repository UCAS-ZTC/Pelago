// Completion-time indexed SQLite queries and artifact-linkage checks for Briefing Home workflow runs.
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { runRowToRecord } from './pelago-pipelines-schema'

export type PelagoBriefingPipelinesFilter = {
  sinceMs: number
  untilMs: number
  limit?: number
  spawnedRunIds?: readonly string[]
  artifactIds?: readonly string[]
  taskIds?: readonly string[]
  contextIds?: readonly string[]
  sessionIds?: readonly string[]
}

export type PelagoBriefingPipelinesResult = {
  items: PelagoPipelineRun[]
  doneCount: number
  failedCount: number
  existingRunIds: string[]
  linkedArtifactIds: string[]
  linkedTaskIds: string[]
  linkedContextIds: string[]
  linkedSessionIds: string[]
}

export function emptyBriefingPipelinesResult(): PelagoBriefingPipelinesResult {
  return {
    items: [],
    doneCount: 0,
    failedCount: 0,
    existingRunIds: [],
    linkedArtifactIds: [],
    linkedTaskIds: [],
    linkedContextIds: [],
    linkedSessionIds: []
  }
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

function jsonArrayContainsId(raw: unknown, id: string): boolean {
  if (typeof raw !== 'string' || !raw) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) && parsed.some((entry) => entry === id)
  } catch {
    return false
  }
}

export function queryBriefingFinishedPipelineRuns(
  db: SyncDatabase,
  filter: PelagoBriefingPipelinesFilter
): PelagoBriefingPipelinesResult {
  const limit = Math.max(1, Math.min(200, Math.floor(filter.limit ?? 25)))
  const baseWhere = `
    COALESCE(settled_at, updated_at) >= ?
    AND COALESCE(settled_at, updated_at) <= ?
    AND +status IN ('completed', 'failed')
    AND dry_run_sinks = 0
    AND NOT (
      json_valid(cursor_json) = 1
      AND COALESCE(json_type(cursor_json, '$.trialOfRevision'), '') IN ('integer', 'real')
    )
  `

  const items = db
    .prepare(
      `SELECT * FROM pipeline_runs
       WHERE ${baseWhere}
       ORDER BY COALESCE(settled_at, updated_at) DESC, run_id DESC
       LIMIT ?`
    )
    .all(filter.sinceMs, filter.untilMs, limit)
    .map(runRowToRecord)

  const countsRow = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS done_count,
         COALESCE(SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_count
       FROM pipeline_runs
       WHERE ${baseWhere}`
    )
    .get(filter.sinceMs, filter.untilMs)

  const spawnedRunIds = uniqueNonEmpty(filter.spawnedRunIds)
  const existingRunIds =
    spawnedRunIds.length > 0
      ? db
          .prepare(
            `SELECT run_id FROM pipeline_runs
             WHERE run_id IN (${spawnedRunIds.map(() => '?').join(', ')})`
          )
          .all(...spawnedRunIds)
          .map((row) => String(row.run_id))
      : []

  const contextIds = uniqueNonEmpty(filter.contextIds)
  const linkedContextIds =
    contextIds.length > 0
      ? db
          .prepare(
            `SELECT run_id FROM pipeline_runs
             WHERE run_id IN (${contextIds.map(() => '?').join(', ')})`
          )
          .all(...contextIds)
          .map((row) => String(row.run_id))
      : []

  const taskIds = uniqueNonEmpty(filter.taskIds)
  const linkedTaskIds =
    taskIds.length > 0
      ? db
          .prepare(
            `SELECT step_exec_id FROM pipeline_step_executions
             WHERE step_exec_id IN (${taskIds.map(() => '?').join(', ')})`
          )
          .all(...taskIds)
          .map((row) => String(row.step_exec_id))
      : []

  const sessionIds = uniqueNonEmpty(filter.sessionIds)
  const linkedSessionIds =
    sessionIds.length > 0
      ? db
          .prepare(
            `SELECT DISTINCT session_id FROM pipeline_step_executions
             WHERE session_id IN (${sessionIds.map(() => '?').join(', ')})`
          )
          .all(...sessionIds)
          .map((row) => String(row.session_id))
      : []

  const artifactIds = uniqueNonEmpty(filter.artifactIds)
  const linkedArtifactIds: string[] = []
  if (artifactIds.length > 0) {
    const runStmt = db.prepare(
      `SELECT artifact_ids_json FROM pipeline_runs
       WHERE artifact_ids_json LIKE ? ESCAPE '\\'
       LIMIT 20`
    )
    const stepStmt = db.prepare(
      `SELECT artifact_ids_json FROM pipeline_step_executions
       WHERE artifact_ids_json LIKE ? ESCAPE '\\'
       LIMIT 20`
    )
    for (const artifactId of artifactIds) {
      const escaped = artifactId.replace(/[\\%_]/g, '\\$&')
      const pat = `%"${escaped}"%`
      const inRun = runStmt
        .all(pat)
        .some((row) => jsonArrayContainsId(row.artifact_ids_json, artifactId))
      if (inRun) {
        linkedArtifactIds.push(artifactId)
        continue
      }
      const inStep = stepStmt
        .all(pat)
        .some((row) => jsonArrayContainsId(row.artifact_ids_json, artifactId))
      if (inStep) {
        linkedArtifactIds.push(artifactId)
      }
    }
  }

  return {
    items,
    doneCount: Number(countsRow?.done_count ?? 0),
    failedCount: Number(countsRow?.failed_count ?? 0),
    existingRunIds,
    linkedArtifactIds,
    linkedTaskIds,
    linkedContextIds,
    linkedSessionIds
  }
}
