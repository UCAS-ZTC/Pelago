// Trajectory, eval-report and running-step SQL queries for PelagoPipelinesStore.
import type {
  PelagoPipelineEvalReport,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { aggregateEvalCases } from './pelago-pipeline-eval-metrics'
import { evalRowToRecord, stepRowToRecord, trajectoryRowToRecord } from './pelago-pipelines-schema'

export function insertTrajectoryEvent(
  db: SyncDatabase,
  event: Omit<PelagoPipelineTrajectoryEvent, 'seq'>
): PelagoPipelineTrajectoryEvent {
  const res = db
    .prepare(
      `INSERT INTO pipeline_trajectory_events (
        event_id, run_id, step_exec_id, node_id, iteration, kind, summary, data_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      event.eventId,
      event.runId,
      event.stepExecId,
      event.nodeId,
      event.iteration,
      event.kind,
      event.summary,
      event.data ? JSON.stringify(event.data) : null,
      event.createdAt
    )
  return { ...event, seq: Number(res.lastInsertRowid) }
}

export function selectTrajectoryEvents(
  db: SyncDatabase,
  runId: string,
  limit = 300
): PelagoPipelineTrajectoryEvent[] {
  const clamped = Math.max(1, Math.min(500, limit))
  return db
    .prepare('SELECT * FROM pipeline_trajectory_events WHERE run_id = ? ORDER BY seq ASC LIMIT ?')
    .all(runId, clamped)
    .map(trajectoryRowToRecord)
}

export function upsertEvalReport(
  db: SyncDatabase,
  report: PelagoPipelineEvalReport
): PelagoPipelineEvalReport {
  db.prepare(
    `INSERT INTO pipeline_eval_reports (
      eval_id, pipeline_id, pipeline_name, status, overrides_json, cases_json,
      aggregate_json, created_at, updated_at, settled_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(eval_id) DO UPDATE SET
      status = excluded.status,
      cases_json = excluded.cases_json,
      aggregate_json = excluded.aggregate_json,
      updated_at = excluded.updated_at,
      settled_at = excluded.settled_at`
  ).run(
    report.evalId,
    report.pipelineId,
    report.pipelineName,
    report.status,
    JSON.stringify(report.overrides),
    JSON.stringify(report.cases),
    JSON.stringify(report.aggregate),
    report.createdAt,
    report.updatedAt,
    report.settledAt
  )
  return report
}

export function selectEvalReport(
  db: SyncDatabase,
  evalId: string
): PelagoPipelineEvalReport | null {
  const row = db.prepare('SELECT * FROM pipeline_eval_reports WHERE eval_id = ?').get(evalId)
  return row ? evalRowToRecord(row) : null
}

export function selectEvalReports(
  db: SyncDatabase,
  pipelineId?: string,
  limit = 20
): PelagoPipelineEvalReport[] {
  const clamped = Math.max(1, Math.min(50, limit))
  if (pipelineId) {
    return db
      .prepare(
        'SELECT * FROM pipeline_eval_reports WHERE pipeline_id = ? ORDER BY created_at DESC LIMIT ?'
      )
      .all(pipelineId, clamped)
      .map(evalRowToRecord)
  }
  return db
    .prepare('SELECT * FROM pipeline_eval_reports ORDER BY created_at DESC LIMIT ?')
    .all(clamped)
    .map(evalRowToRecord)
}

/** Evals the last process left running: their open cases and they themselves failed. */
export function failStaleEvals(db: SyncDatabase, now: number, reason: string): number {
  const stale = db
    .prepare("SELECT * FROM pipeline_eval_reports WHERE status IN ('submitted', 'working')")
    .all()
    .map(evalRowToRecord)
  for (const report of stale) {
    const cases = report.cases.map((c) =>
      c.candidateStatus === 'submitted' || c.candidateStatus === 'working'
        ? { ...c, candidateStatus: 'failed' as const, errorMessage: c.errorMessage ?? reason }
        : c
    )
    upsertEvalReport(db, {
      ...report,
      status: 'failed',
      cases,
      aggregate: aggregateEvalCases(cases),
      updatedAt: now,
      settledAt: now
    })
  }
  return stale.length
}

/** The step this chat is working on now, in any run or in the one named. */
export function selectActiveStepOfSession(
  db: SyncDatabase,
  sessionId: string,
  runId?: string
): PelagoPipelineStepExecution | null {
  const row = db
    .prepare(
      `SELECT s.* FROM pipeline_step_executions s
         JOIN pipeline_runs r ON r.run_id = s.run_id
        WHERE s.session_id = ? AND (? IS NULL OR s.run_id = ?)
          AND s.status IN ('submitted', 'working')
          AND r.status IN ('submitted', 'working')
        LIMIT 1`
    )
    .get(sessionId, runId ?? null, runId ?? null)
  return row ? stepRowToRecord(row) : null
}

/** Latest pipeline step bound to `sessionId` across all statuses so recovered/failed step chats stay identified. */
export function selectLatestStepOfSession(
  db: SyncDatabase,
  sessionId: string
): PelagoPipelineStepExecution | null {
  const row = db
    .prepare(
      `SELECT * FROM pipeline_step_executions
        WHERE session_id = ?
        ORDER BY COALESCE(updated_at, started_at, 0) DESC, rowid DESC
        LIMIT 1`
    )
    .get(sessionId)
  return row ? stepRowToRecord(row) : null
}

/** Chats of the steps of runs that were stopped since then. */
export function selectStoppedStepChats(
  db: SyncDatabase,
  since: number
): { sessionId: string; stoppedAt: number }[] {
  return db
    .prepare(
      `SELECT s.session_id AS id, MAX(r.settled_at) AS at FROM pipeline_step_executions s
         JOIN pipeline_runs r ON r.run_id = s.run_id
        WHERE r.status = 'canceled' AND r.settled_at >= ? AND s.session_id IS NOT NULL
        GROUP BY s.session_id`
    )
    .all(since)
    .map((row) => ({ sessionId: String(row.id), stoppedAt: Number(row.at) }))
}
