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
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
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
  confirmPipelineDraft,
  discardPipelineDraft,
  endPipelineDraft,
  endPipelineDraftsOfBot,
  keepTrialOfDraft,
  NOT_A_TRIAL_SQL,
  savePipelineDraft,
  selectApprovalForRun,
  selectConfirmation,
  selectDraftGrants,
  selectDefinitionForRun,
  selectPipelineDraft,
  selectPipelineDrafts,
  type ConfirmPipelineDraftOutcome,
  type PipelineDraftInput,
  type PipelineDraftOutcome,
  type WorkflowToolGrant
} from './pelago-pipeline-draft-store'
import {
  undoConfirmPipelineDraft,
  type UndoConfirmPipelineDraftInput,
  type UndoConfirmPipelineDraftOutcome
} from './pelago-pipeline-draft-undo-store'
import {
  casUpdatePipelineRun,
  casUpdateStepExecution,
  insertPipelineRun,
  selectApprovalDeadlines,
  selectPipelineRun,
  selectPipelineRunsPage,
  upsertStepExecution
} from './pelago-pipelines-run-store'
import { selectPipelineRunsKeyset, type PelagoPipelineRunsKeysetFilter } from './pelago-pipelines-run-keyset'
import { queryBriefingFinishedPipelineRuns, type PelagoBriefingPipelinesFilter } from './pelago-pipelines-finished-queries'
import {
  stepRowToRecord,
  type PelagoPipelineRunPatch,
  type PelagoPipelineRunsListFilter,
  type PelagoPipelineStepPatch
} from './pelago-pipelines-schema'
import {
  selectRecoverablePipelineRuns,
  settleActivePipelineStepsForRun
} from './pelago-pipelines-store-helpers'
import {
  failStaleEvals,
  insertTrajectoryEvent,
  selectEvalReport,
  selectEvalReports,
  selectActiveStepOfSession,
  selectLatestStepOfSession,
  selectStoppedStepChats,
  selectTrajectoryEvents,
  upsertEvalReport
} from './pelago-pipelines-trajectory-store'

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
      if (deleted) { this.db.prepare('DELETE FROM pipeline_confirmations WHERE pipeline_id = ?').run(pipelineId) }
      endPipelineDraft(this.db, pipelineId, 'deleted')
      return deleted
    })
  }

  getDefinitionForRun(runId: string): PelagoPipelineDefinition | null { return selectDefinitionForRun(this.db, runId) }
  listDrafts(): PelagoWorkflowDraft[] { return selectPipelineDrafts(this.db) }
  getDraft(pipelineId: string): PelagoWorkflowDraft | null { return selectPipelineDraft(this.db, pipelineId) }
  saveDraft(input: PipelineDraftInput, now = Date.now()): PelagoWorkflowDraft {
    return withPipelineTransaction(this.db, () => savePipelineDraft(this.db, input, now))
  }
  getApprovalForRun(runId: string): ReturnType<typeof selectApprovalForRun> { return selectApprovalForRun(this.db, runId) }
  getConfirmation(pipelineId: string): ReturnType<typeof selectConfirmation> { return selectConfirmation(this.db, pipelineId) }
  getDraftGrants(pipelineId: string): WorkflowToolGrant[] { return selectDraftGrants(this.db, pipelineId) }
  confirmDraft(pipelineId: string, revision: number, now = Date.now()): ConfirmPipelineDraftOutcome {
    return withPipelineTransaction(this.db, () => confirmPipelineDraft(this.db, pipelineId, revision, now))
  }
  undoConfirmDraft(input: UndoConfirmPipelineDraftInput, now = Date.now()): UndoConfirmPipelineDraftOutcome {
    return withPipelineTransaction(this.db, () => undoConfirmPipelineDraft(this.db, input, now))
  }
  discardDraft(pipelineId: string, revision: number): PipelineDraftOutcome {
    return withPipelineTransaction(this.db, () => discardPipelineDraft(this.db, pipelineId, revision))
  }
  endDraftsOfBot(botId: string): number { return endPipelineDraftsOfBot(this.db, botId) }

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

  /** `trialRevision`: of the plan that waits for this workflow, which the run keeps a copy of. */
  createRun(
    run: PelagoPipelineRun,
    event?: RunTransition['event'],
    trialRevision?: number
  ): PelagoPipelineRun {
    return withPipelineTransaction(this.db, () => {
      const inserted = insertPipelineRun(this.db, run)
      if (trialRevision !== undefined) {
        keepTrialOfDraft(this.db, run.runId, run.pipelineId, trialRevision)
      }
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

  listRunsKeyset(filter?: PelagoPipelineRunsKeysetFilter): PelagoPipelineRun[] {
    return selectPipelineRunsKeyset(this.db, filter)
  }

  queryBriefingRuns = (filter: PelagoBriefingPipelinesFilter) => queryBriefingFinishedPipelineRuns(this.db, filter)

  readApprovalDeadlines(nowMs: number): { dueRunIds: string[]; nextTimeoutAt: number | null } {
    return selectApprovalDeadlines(this.db, nowMs)
  }

  /** Of one workflow: its own runs, so that a trial of a changed plan never holds back the saved version. */
  countActiveRuns(pipelineId?: string): number {
    const sql = "SELECT COUNT(*) AS cnt FROM pipeline_runs WHERE status IN ('submitted', 'working')"
    const query = this.db.prepare(pipelineId ? `${sql} AND pipeline_id = ? AND ${NOT_A_TRIAL_SQL}` : sql)
    return Number((pipelineId ? query.get(pipelineId) : query.get())?.cnt ?? 0)
  }

  commitRunTransition(input: RunTransition): ReturnType<typeof applyRunTransition> {
    return withPipelineTransaction(this.db, () => applyRunTransition(this, input))
  }

  listRecoverableRuns(): PelagoPipelineRun[] {
    return selectRecoverablePipelineRuns(this.db)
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
    return selectActiveStepOfSession(this.db, sessionId)
  }

  findLatestStepExecutionBySession = (sessionId: string) => selectLatestStepOfSession(this.db, sessionId)
  listStoppedStepChats = (since: number) => selectStoppedStepChats(this.db, since)

  findActiveStepExecutionBySessionAndRun(
    sessionId: string,
    runId: string
  ): PelagoPipelineStepExecution | null {
    return selectActiveStepOfSession(this.db, sessionId, runId)
  }

  settleActiveStepsForRun(
    runId: string,
    status: PelagoTaskState,
    errorMessage: string | null,
    now = Date.now(),
    includeWaiting = false
  ): number {
    return settleActivePipelineStepsForRun(this.db, runId, status, errorMessage, now, includeWaiting)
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
    return withPipelineTransaction(this.db, () => failStaleEvals(this.db, now, reason))
  }
  pruneRetention(now = Date.now()): number { return withPipelineTransaction(this.db, () => prunePipelineRunsRetention(this.db, now)) }
}
