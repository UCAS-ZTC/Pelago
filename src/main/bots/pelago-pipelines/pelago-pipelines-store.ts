// SQLite store for Pelago SOP Pipelines, Runs, Trajectories, and Eval Reports. Runs inside bots DB worker only.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineRun,
  PelagoPipelineSchedule,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoTaskState } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { shrinkAndReclaimIdleWalDatabase } from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
import { openPipelineDatabase, withPipelineTransaction } from './pelago-pipelines-database'
import { applyRunTransition, type RunTransition } from './pelago-pipeline-transitions'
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
  selectApprovalDeadlines,
  selectPipelineRun,
  selectPipelineRunsPage,
  upsertStepExecution
} from './pelago-pipelines-run-store'
import {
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
import { aggregateEvalCases } from './pelago-pipeline-eval-metrics'
import { evalRowToRecord } from './pelago-pipelines-schema'

export type { PelagoPipelineRunPatch, PelagoPipelineRunsListFilter, PelagoPipelineStepPatch }

export class PelagoPipelinesStore {
  private closed = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): PelagoPipelinesStore {
    return new PelagoPipelinesStore(openPipelineDatabase(path))
  }

  dispose(): void { if (!this.closed) { this.closed = true; this.db.close() } }
  shrinkMemory(): void { shrinkAndReclaimIdleWalDatabase(this.db) }
  listDefinitions(enabledOnly = false): PelagoPipelineDefinition[] { return selectPipelineDefinitions(this.db, enabledOnly) }
  getDefinition(pipelineId: string): PelagoPipelineDefinition | null { return selectPipelineDefinition(this.db, pipelineId) }
  upsertDefinition(def: PelagoPipelineDefinition): PelagoPipelineDefinition { return upsertPipelineDefinition(this.db, def) }
  upsertDefinitionsAtomic(defs: readonly PelagoPipelineDefinition[]): PelagoPipelineDefinition[] {
    return withPipelineTransaction(this.db, () => defs.map((def) => upsertPipelineDefinition(this.db, def)))
  }
  toggleDefinition(pipelineId: string, enabled: boolean, now = Date.now()): PelagoPipelineDefinition | null {
    const res = this.db.prepare('UPDATE pipeline_definitions SET enabled = ?, updated_at = ? WHERE pipeline_id = ?').run(enabled ? 1 : 0, now, pipelineId)
    return Number(res.changes) > 0 ? this.getDefinition(pipelineId) : null
  }
  setDefinitionSchedule(pipelineId: string, schedule: PelagoPipelineSchedule | null, now = Date.now()): PelagoPipelineDefinition | null {
    const res = this.db.prepare('UPDATE pipeline_definitions SET schedule_json = ?, updated_at = ? WHERE pipeline_id = ?').run(schedule ? JSON.stringify(schedule) : null, now, pipelineId)
    return Number(res.changes) > 0 ? this.getDefinition(pipelineId) : null
  }
  deleteDefinition(pipelineId: string): boolean {
    return withPipelineTransaction(this.db, () => {
      const deleted = this.db.prepare('DELETE FROM pipeline_definitions WHERE pipeline_id = ?').run(pipelineId).changes > 0
      if (deleted) { this.db.prepare('DELETE FROM pipeline_cron_slots WHERE pipeline_id = ?').run(pipelineId) }
      return deleted
    })
  }

  claimCronSlot(pipelineId: string, minute: number): boolean {
    if (!Number.isSafeInteger(minute) || minute <= 0) {
      throw new Error('Invalid pipeline schedule minute.')
    }
    const result = this.db.prepare(
      `INSERT INTO pipeline_cron_slots (pipeline_id, due_minute) VALUES (?, ?)
       ON CONFLICT(pipeline_id) DO UPDATE SET due_minute = excluded.due_minute
       WHERE excluded.due_minute > pipeline_cron_slots.due_minute`
    ).run(pipelineId, minute)
    return Number(result.changes) === 1
  }

  createScheduledRun(
    run: PelagoPipelineRun,
    event: RunTransition['event'],
    minute: number
  ): PelagoPipelineRun | null {
    return withPipelineTransaction(this.db, () =>
      this.claimCronSlot(run.pipelineId, minute) ? this.createRun(run, event) : null
    )
  }

  createRun(run: PelagoPipelineRun, event?: RunTransition['event']): PelagoPipelineRun {
    return withPipelineTransaction(this.db, () => {
      const inserted = insertPipelineRun(this.db, run)
      if (event) {
        this.appendTrajectory({ ...event, runId: run.runId })
      }
      prunePipelineRunsRetention(this.db, Date.now())
      return inserted
    })
  }

  getRun(runId: string): PelagoPipelineRun | null {
    return selectPipelineRun(this.db, runId)
  }

  listRuns(filter?: PelagoPipelineRunsListFilter): PelagoPipelineRun[] {
    return this.listRunsPage(filter).runs
  }

  listRunsPage(filter?: PelagoPipelineRunsListFilter): { runs: PelagoPipelineRun[]; total: number } {
    return selectPipelineRunsPage(this.db, filter)
  }

  readApprovalDeadlines(nowMs: number): { dueRunIds: string[]; nextTimeoutAt: number | null } {
    return selectApprovalDeadlines(this.db, nowMs)
  }

  countActiveRuns(pipelineId?: string): number {
    const sql = "SELECT COUNT(*) AS cnt FROM pipeline_runs WHERE status IN ('submitted', 'working')"
    const query = this.db.prepare(pipelineId ? `${sql} AND pipeline_id = ?` : sql)
    return Number((pipelineId ? query.get(pipelineId) : query.get())?.cnt ?? 0)
  }

  commitRunTransition(input: RunTransition): ReturnType<typeof applyRunTransition> {
    return withPipelineTransaction(this.db, () => applyRunTransition(this, input))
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

  saveStepExecution(step: PelagoPipelineStepExecution, checkRun = false): PelagoPipelineStepExecution {
    if (
      checkRun &&
      !this.db
        .prepare(
          "SELECT 1 FROM pipeline_runs WHERE run_id = ? AND (status = 'working' OR (status = 'input-required' AND paused_reason = 'owner_paused'))"
        )
        .get(step.runId)
    ) {
      throw new Error('Pipeline is no longer running.')
    }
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
    now = Date.now(),
    includeWaiting = false
  ): number {
    const res = this.db
      .prepare(
        `UPDATE pipeline_step_executions
            SET status = ?, error_message = COALESCE(error_message, ?), finished_at = ?, updated_at = ?
          WHERE run_id = ? AND (status IN ('submitted', 'working') OR (? = 1 AND status = 'input-required'))`
      )
      .run(status, errorMessage, now, now, runId, includeWaiting ? 1 : 0)
    return Number(res.changes)
  }

  appendTrajectory(event: Omit<PelagoPipelineTrajectoryEvent, 'seq'>): PelagoPipelineTrajectoryEvent {
    return insertTrajectoryEvent(this.db, event)
  }
  listTrajectory(runId: string, limit?: number): PelagoPipelineTrajectoryEvent[] {
    return selectTrajectoryEvents(this.db, runId, limit)
  }
  saveEvalReport(report: PelagoPipelineEvalReport): PelagoPipelineEvalReport {
    return withPipelineTransaction(this.db, () => {
      const saved = upsertEvalReport(this.db, report)
      prunePipelineEvalsRetention(this.db, Date.now())
      return saved
    })
  }
  getEvalReport(evalId: string): PelagoPipelineEvalReport | null { return selectEvalReport(this.db, evalId) }
  listEvalReports(pipelineId?: string, limit?: number): PelagoPipelineEvalReport[] { return selectEvalReports(this.db, pipelineId, limit) }
  failStaleEvalReports(
    now = Date.now(),
    reason = 'Host restarted while model-swap evaluation was in progress.'
  ): number {
    return withPipelineTransaction(this.db, () => {
      const stale = this.db
        .prepare("SELECT * FROM pipeline_eval_reports WHERE status IN ('submitted', 'working')")
        .all()
        .map(evalRowToRecord)
      for (const report of stale) {
        const updatedCases = report.cases.map((c) =>
          c.candidateStatus === 'submitted' || c.candidateStatus === 'working'
            ? { ...c, candidateStatus: 'failed' as const, errorMessage: c.errorMessage ?? reason }
            : c
        )
        upsertEvalReport(this.db, {
          ...report,
          status: 'failed',
          cases: updatedCases,
          aggregate: aggregateEvalCases(updatedCases),
          updatedAt: now,
          settledAt: now
        })
      }
      return stale.length
    })
  }
  pruneRetention(now = Date.now()): number { return withPipelineTransaction(this.db, () => prunePipelineRunsRetention(this.db, now)) }
}
