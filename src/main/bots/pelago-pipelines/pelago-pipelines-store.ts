// SQLite store for Pelago SOP Pipelines, Runs, Trajectories, and Eval Reports. Runs inside bots DB worker only.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineRun,
  PelagoPipelineSchedule,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoTaskState } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import {
  prunePipelineEvalsRetention,
  prunePipelineRunsRetention,
  selectPipelineDefinition,
  selectPipelineDefinitions,
  upsertPipelineDefinition
} from './pelago-pipelines-definition-store'
import {
  casUpdatePipelineRun,
  casUpdateStepExecution,
  insertPipelineRun,
  selectPipelineRun,
  selectPipelineRuns,
  upsertStepExecution
} from './pelago-pipelines-run-store'
import {
  PELAGO_PIPELINES_SCHEMA,
  runRowToRecord,
  stepRowToRecord,
  type PelagoPipelineRunPatch,
  type PelagoPipelineRunsListFilter,
  type PelagoPipelineStepPatch
} from './pelago-pipelines-schema'
import {
  insertTrajectoryEvent,
  selectEvalReport,
  selectEvalReports,
  selectTrajectoryEvents,
  upsertEvalReport
} from './pelago-pipelines-trajectory-store'

export type {
  PelagoPipelineRunPatch,
  PelagoPipelineRunsListFilter,
  PelagoPipelineStepPatch
} from './pelago-pipelines-schema'

export class PelagoPipelinesStore {
  private closed = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): PelagoPipelinesStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    db.pragma('journal_mode = WAL')
    db.pragma('busy_timeout = 5000')
    db.exec(PELAGO_PIPELINES_SCHEMA)
    try {
      db.exec('ALTER TABLE pipeline_definitions ADD COLUMN schedule_json TEXT')
    } catch {
      // Column already exists on fresh or migrated databases.
    }
    try {
      db.exec('ALTER TABLE pipeline_step_executions ADD COLUMN usage_json TEXT')
    } catch {
      // Column already exists on fresh or migrated databases.
    }
    hardenSqliteDatabaseFiles(path)
    return new PelagoPipelinesStore(db)
  }

  private runInTransaction<T>(fn: () => T): T {
    if (this.db.isTransaction) {
      return fn()
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Ignore secondary rollback errors.
      }
      throw error
    }
  }

  dispose(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.db.close()
  }

  shrinkMemory(): void {
    if (!this.db.isTransaction) {
      try {
        this.db.pragma('shrink_memory')
      } catch {
        // Best-effort page cache release.
      }
    }
  }

  listDefinitions(enabledOnly = false): PelagoPipelineDefinition[] {
    return selectPipelineDefinitions(this.db, enabledOnly)
  }

  getDefinition(pipelineId: string): PelagoPipelineDefinition | null {
    return selectPipelineDefinition(this.db, pipelineId)
  }

  upsertDefinition(def: PelagoPipelineDefinition): PelagoPipelineDefinition {
    return upsertPipelineDefinition(this.db, def)
  }

  upsertDefinitionsAtomic(defs: readonly PelagoPipelineDefinition[]): PelagoPipelineDefinition[] {
    return this.runInTransaction(() => defs.map((def) => upsertPipelineDefinition(this.db, def)))
  }

  toggleDefinition(
    pipelineId: string,
    enabled: boolean,
    now = Date.now()
  ): PelagoPipelineDefinition | null {
    const res = this.db
      .prepare('UPDATE pipeline_definitions SET enabled = ?, updated_at = ? WHERE pipeline_id = ?')
      .run(enabled ? 1 : 0, now, pipelineId)
    return Number(res.changes) > 0 ? this.getDefinition(pipelineId) : null
  }

  setDefinitionSchedule(
    pipelineId: string,
    schedule: PelagoPipelineSchedule | null,
    now = Date.now()
  ): PelagoPipelineDefinition | null {
    const res = this.db
      .prepare(
        'UPDATE pipeline_definitions SET schedule_json = ?, updated_at = ? WHERE pipeline_id = ?'
      )
      .run(schedule ? JSON.stringify(schedule) : null, now, pipelineId)
    return Number(res.changes) > 0 ? this.getDefinition(pipelineId) : null
  }

  deleteDefinition(pipelineId: string): boolean {
    return (
      this.db.prepare('DELETE FROM pipeline_definitions WHERE pipeline_id = ?').run(pipelineId)
        .changes > 0
    )
  }

  createRun(run: PelagoPipelineRun): PelagoPipelineRun {
    return this.runInTransaction(() => {
      const inserted = insertPipelineRun(this.db, run)
      prunePipelineRunsRetention(this.db, Date.now())
      return inserted
    })
  }

  getRun(runId: string): PelagoPipelineRun | null {
    return selectPipelineRun(this.db, runId)
  }

  listRuns(filter?: PelagoPipelineRunsListFilter): PelagoPipelineRun[] {
    return selectPipelineRuns(this.db, filter)
  }

  countActiveRuns(pipelineId?: string): number {
    const row = pipelineId
      ? this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM pipeline_runs
              WHERE pipeline_id = ? AND status IN ('submitted', 'working')`
          )
          .get(pipelineId)
      : this.db
          .prepare(
            `SELECT COUNT(*) AS cnt FROM pipeline_runs WHERE status IN ('submitted', 'working')`
          )
          .get()
    return Number(row?.cnt ?? 0)
  }

  listRecoverableRuns(): PelagoPipelineRun[] {
    return this.db
      .prepare(
        `SELECT * FROM pipeline_runs WHERE status IN ('submitted', 'working') ORDER BY created_at ASC`
      )
      .all()
      .map(runRowToRecord)
  }

  hasActiveRunForSession(sessionId: string): boolean {
    return Boolean(
      this.db
        .prepare(
          `SELECT 1 AS ok FROM pipeline_step_executions s
            JOIN pipeline_runs r ON r.run_id = s.run_id
           WHERE s.session_id = ? AND r.status IN ('submitted', 'working')
           LIMIT 1`
        )
        .get(sessionId)
    )
  }

  updateRunState(
    runId: string,
    expectedStatuses: readonly PelagoTaskState[],
    patch: PelagoPipelineRunPatch
  ): PelagoPipelineRun | null {
    return casUpdatePipelineRun(this.db, runId, expectedStatuses, patch)
  }

  requestRunPause(runId: string, now = Date.now()): PelagoPipelineRun | null {
    return casUpdatePipelineRun(this.db, runId, ['submitted', 'working'], {
      pauseRequested: true,
      updatedAt: now
    })
  }

  saveStepExecution(step: PelagoPipelineStepExecution): PelagoPipelineStepExecution {
    return upsertStepExecution(this.db, step)
  }

  updateStepExecutionStatus(
    stepExecId: string,
    expectedStatuses: readonly PelagoTaskState[],
    patch: PelagoPipelineStepPatch
  ): PelagoPipelineStepExecution | null {
    return casUpdateStepExecution(this.db, stepExecId, expectedStatuses, patch)
  }

  getStepExecution(stepExecId: string): PelagoPipelineStepExecution | null {
    const row = this.db
      .prepare('SELECT * FROM pipeline_step_executions WHERE step_exec_id = ?')
      .get(stepExecId)
    return row ? stepRowToRecord(row) : null
  }

  listStepExecutions(runId: string): PelagoPipelineStepExecution[] {
    return this.db
      .prepare(
        'SELECT * FROM pipeline_step_executions WHERE run_id = ? ORDER BY COALESCE(started_at, updated_at) ASC, rowid ASC'
      )
      .all(runId)
      .map(stepRowToRecord)
  }

  findStepExecutionByDelegation(delegationId: string): PelagoPipelineStepExecution | null {
    const row = this.db
      .prepare('SELECT * FROM pipeline_step_executions WHERE delegation_id = ? LIMIT 1')
      .get(delegationId)
    return row ? stepRowToRecord(row) : null
  }

  findActiveStepExecutionBySession(sessionId: string): PelagoPipelineStepExecution | null {
    const row = this.db
      .prepare(
        `SELECT s.* FROM pipeline_step_executions s
           JOIN pipeline_runs r ON r.run_id = s.run_id
          WHERE s.session_id = ?
            AND s.status IN ('submitted', 'working')
            AND r.status IN ('submitted', 'working')
          LIMIT 1`
      )
      .get(sessionId)
    return row ? stepRowToRecord(row) : null
  }

  findActiveStepExecutionBySessionAndRun(
    sessionId: string,
    runId: string
  ): PelagoPipelineStepExecution | null {
    const row = this.db
      .prepare(
        `SELECT s.* FROM pipeline_step_executions s
           JOIN pipeline_runs r ON r.run_id = s.run_id
          WHERE s.session_id = ? AND s.run_id = ?
            AND s.status IN ('submitted', 'working')
            AND r.status IN ('submitted', 'working')
          LIMIT 1`
      )
      .get(sessionId, runId)
    return row ? stepRowToRecord(row) : null
  }

  settleActiveStepsForRun(
    runId: string,
    status: PelagoTaskState,
    errorMessage: string | null,
    now = Date.now()
  ): number {
    const res = this.db
      .prepare(
        `UPDATE pipeline_step_executions
            SET status = ?, error_message = COALESCE(error_message, ?), finished_at = ?, updated_at = ?
          WHERE run_id = ? AND status IN ('submitted', 'working')`
      )
      .run(status, errorMessage, now, now, runId)
    return Number(res.changes)
  }

  appendTrajectory(event: Omit<PelagoPipelineTrajectoryEvent, 'seq'>): PelagoPipelineTrajectoryEvent {
    return insertTrajectoryEvent(this.db, event)
  }
  listTrajectory(runId: string, limit?: number): PelagoPipelineTrajectoryEvent[] {
    return selectTrajectoryEvents(this.db, runId, limit)
  }
  saveEvalReport(report: PelagoPipelineEvalReport): PelagoPipelineEvalReport {
    return this.runInTransaction(() => {
      const saved = upsertEvalReport(this.db, report)
      prunePipelineEvalsRetention(this.db, Date.now())
      return saved
    })
  }
  getEvalReport(evalId: string): PelagoPipelineEvalReport | null { return selectEvalReport(this.db, evalId) }
  listEvalReports(pipelineId?: string, limit?: number): PelagoPipelineEvalReport[] { return selectEvalReports(this.db, pipelineId, limit) }
  pruneRetention(now = Date.now()): number { return this.runInTransaction(() => prunePipelineRunsRetention(this.db, now)) }
}
