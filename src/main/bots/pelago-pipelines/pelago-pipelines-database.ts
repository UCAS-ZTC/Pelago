import {
  hasTableColumn,
  openWalDatabase,
  runInWalTransaction
} from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
import { repairPipelineHistory } from './pelago-pipeline-history-repair'
import { PELAGO_PIPELINES_SCHEMA } from './pelago-pipelines-ddl'

export function withPipelineTransaction<T>(db: SyncDatabase, fn: () => T): T {
  return runInWalTransaction(db, fn)
}

/** Raise it with every change below, and add an upgrade test from the version before. 1: plans that wait
 *  for their owner; workflows nobody gave a time limit get the one that fits their steps.
 *  2: partial completion-time index (`idx_pipeline_runs_finished_at`) for Briefing Home queries. */
export const PIPELINES_SCHEMA_VERSION = 2

/** The limits earlier versions wrote without being asked: 10 minutes for a saved workflow, 30 for one an
 *  employee made. No screen ever set another, and steps with tools need longer. */
const UNASKED_DURATIONS_MS = [10 * 60_000, 30 * 60_000]

export function openPipelineDatabase(path: string): SyncDatabase {
  return openWalDatabase({
    path,
    busyTimeoutMs: 5_000,
    schemaVersion: PIPELINES_SCHEMA_VERSION,
    migrate: (db, currentVersion) => {
      db.exec(PELAGO_PIPELINES_SCHEMA)
      if (!hasTableColumn(db, 'pipeline_definitions', 'schedule_json')) {
        db.exec('ALTER TABLE pipeline_definitions ADD COLUMN schedule_json TEXT')
      }
      if (!hasTableColumn(db, 'pipeline_definitions', 'default_worktree_id')) {
        db.exec('ALTER TABLE pipeline_definitions ADD COLUMN default_worktree_id TEXT')
      }
      if (!hasTableColumn(db, 'pipeline_definitions', 'requires_workspace')) {
        db.exec('ALTER TABLE pipeline_definitions ADD COLUMN requires_workspace INTEGER NOT NULL DEFAULT 0')
      }
      if (!hasTableColumn(db, 'pipeline_step_executions', 'usage_json')) {
        db.exec('ALTER TABLE pipeline_step_executions ADD COLUMN usage_json TEXT')
      }
      if (!hasTableColumn(db, 'pipeline_step_executions', 'rendered_prompt')) {
        db.exec('ALTER TABLE pipeline_step_executions ADD COLUMN rendered_prompt TEXT')
      }
      for (const column of ['tool_uses_json', 'model_source', 'sub_agent_models_json']) {
        if (!hasTableColumn(db, 'pipeline_step_executions', column)) {
          db.exec(`ALTER TABLE pipeline_step_executions ADD COLUMN ${column} TEXT`)
        }
      }
      repairPipelineHistory(db)
      if (currentVersion < 1) {
        db.prepare(
          'UPDATE pipeline_definitions SET max_duration_ms = NULL WHERE max_duration_ms IN (?, ?)'
        ).run(...UNASKED_DURATIONS_MS)
      }
    }
  })
}
