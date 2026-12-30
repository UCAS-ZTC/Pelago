// Helper SQL queries for `PelagoPipelinesStore` run recovery and step settlement.
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoTaskState } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import { runRowToRecord } from './pelago-pipelines-schema'

export function selectRecoverablePipelineRuns(db: SyncDatabase): PelagoPipelineRun[] {
  return db
    .prepare(
      `SELECT * FROM pipeline_runs WHERE status IN ('submitted', 'working') ORDER BY created_at ASC`
    )
    .all()
    .map(runRowToRecord)
}

export function settleActivePipelineStepsForRun(
  db: SyncDatabase,
  runId: string,
  status: PelagoTaskState,
  errorMessage: string | null,
  now: number,
  includeWaiting: boolean
): number {
  const res = db
    .prepare(
      `UPDATE pipeline_step_executions
          SET status = ?, error_message = COALESCE(error_message, ?), finished_at = ?, updated_at = ?
        WHERE run_id = ? AND (status IN ('submitted', 'working') OR (? = 1 AND status = 'input-required'))`
    )
    .run(status, errorMessage, now, now, runId, includeWaiting ? 1 : 0)
  return Number(res.changes)
}
