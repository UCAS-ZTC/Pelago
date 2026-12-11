// Trajectory and eval-report SQL queries for PelagoPipelinesStore.
import type {
  PelagoPipelineEvalReport,
  PelagoPipelineTrajectoryEvent
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { evalRowToRecord, trajectoryRowToRecord } from './pelago-pipelines-schema'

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
