// Runtime host wrapper for Pelago SOP Pipelines: zero-idle DB worker guard, event wiring, and cross-step artifact auth.
import { access } from 'node:fs/promises'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineRun,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowDraft } from '../../../shared/ztc-bots/pelago-workflow-plan'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { subscribeSystemPowerLifecycle } from '../../power/system-power-lifecycle'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { createCronStateFileStore } from './pelago-pipeline-cron-state-store'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { reconcilePipelineProposals } from './pelago-pipeline-history-repair'
import { PelagoPipelineEvalRunner } from './pelago-pipeline-eval-runner'
import {
  buildPelagoPipelineEngineDeps,
  forwardBotTurnEventToPipelineEngine,
  recoverStalePipelineEvalReports
} from './pelago-pipeline-host-engine-deps'
import { PelagoPipelineScheduler } from './pelago-pipeline-scheduler'
import { pelagoPipelinesStoreFile, type PelagoPipelinesRemote } from './pelago-pipelines-ops'
import type { PelagoPipelineRunsKeysetFilter } from './pelago-pipelines-run-keyset'
import {
  emptyBriefingPipelinesResult,
  type PelagoBriefingPipelinesFilter,
  type PelagoBriefingPipelinesResult
} from './pelago-pipelines-finished-queries'
import type { PelagoPipelineRunsListFilter } from './pelago-pipelines-schema'

export type PelagoPipelineSessionStepLookup =
  | { kind: 'found'; step: PelagoPipelineStepExecution }
  | { kind: 'none' }
  | { kind: 'unreadable' }

export class PelagoPipelinesHost {
  private readonly stores = new Map<string, PelagoPipelinesRemote>()
  private disposed = false
  private recoveryPending = false
  private proposalRecoveryPending = false
  private startPromise: Promise<void> | null = null
  private unsubscribeEvents: (() => void) | null = null
  private unsubscribePower: (() => void) | null = null
  readonly engine: PelagoPipelineEngine
  readonly evalRunner: PelagoPipelineEvalRunner
  readonly scheduler: PelagoPipelineScheduler

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'pipelines'>
      runtime: () => OrcaRuntimeService
      notify: () => void
    }
  ) {
    this.engine = new PelagoPipelineEngine(
      buildPelagoPipelineEngineDeps({
        runtime: deps.runtime,
        store: () => this.store(),
        engine: () => this.engine,
        notifyChanged: deps.notify,
        onApprovalTimeoutScheduled: () => {
          void this.syncSchedule()
        }
      })
    )

    this.evalRunner = new PelagoPipelineEvalRunner({
      store: () => this.store(),
      engine: this.engine,
      notifyChanged: deps.notify
    })

    this.scheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => {
        // Use the scheduler's serialized retry path on a transient startup failure.
        if (this.recoveryPending) {
          if (await this.hasActiveStore()) {
            await this.engine.recoverInterruptedRuns()
            await this.recoverStaleEvalReports()
            this.proposalRecoveryPending = true
          }
          this.recoveryPending = false
        }
        return this.listDefinitions(true)
      },
      countActiveRuns: async (pipelineId) =>
        (await this.hasActiveStore()) ? this.store().countActiveRuns(pipelineId) : 0,
      checkApprovalTimeouts: async () => {
        if (!(await this.hasActiveStore())) {
          return { expiredCount: 0, nextTimeoutAt: null }
        }
        const result = await this.engine.expireTimedOutApprovals()
        if (this.proposalRecoveryPending) {
          try {
            await reconcilePipelineProposals(this.store(), this.deps.runtime().pelagoOrg)
            this.proposalRecoveryPending = false
          } catch (error) {
            // The organization DB may be locked independently of pipeline state.
            console.warn('[pelago-pipelines] retrying approval reconciliation', error)
            return { ...result, nextTimeoutAt: Math.min(result.nextTimeoutAt ?? Infinity, Date.now() + 60_000) }
          }
        }
        return result
      },
      stateStore: createCronStateFileStore(),
      recordSkippedSlot: (id, slot) => this.store().claimCronSlot(id, slot),
      startScheduledRun: (def, slot) => this.engine.startScheduledRun(def, slot),
      isEmergencyStopped: () => isRuntimeEmergencyStopped(deps.runtime())
    })
  }

  store(): PelagoPipelinesRemote {
    const path = pelagoPipelinesStoreFile(getProfileUserDataPath())
    let s = this.stores.get(path)
    if (!s) {
      s = this.deps.db.pipelines(path)
      this.stores.set(path, s)
    }
    return s
  }

  private async hasActiveStore(): Promise<boolean> {
    if (this.disposed) {
      return false
    }
    const path = pelagoPipelinesStoreFile(getProfileUserDataPath())
    if (this.stores.has(path)) {
      return true
    }
    try {
      await access(path)
      return true
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return false
      }
      throw error
    }
  }

  /** Subscribes to event bus for zero-polling step settlement and recovers interrupted runs lazily. */
  start(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve()
    }
    const runtime = this.deps.runtime()
    if (!this.unsubscribeEvents) {
      this.recoveryPending = true
      this.unsubscribeEvents = runtime.ztcEvents.engine.onEventEmitted((envelope) => {
        forwardBotTurnEventToPipelineEngine(this.engine, envelope)
      })
    }
    if (!this.unsubscribePower) {
      this.unsubscribePower = subscribeSystemPowerLifecycle({
        onSuspend: () => {},
        onResume: () => {
          void this.syncSchedule()
        }
      })
    }
    const started = this.scheduler.sync().catch((error: unknown) => {
      if (this.startPromise === started) {
        this.startPromise = null
      }
      throw error
    })
    this.startPromise = started
    return started
  }

  /** Resolves once an in-flight startup sync/recovery pass has settled; returns immediately if `start()` was not called. */
  async whenStarted(): Promise<void> {
    if (this.startPromise) {
      await this.startPromise
    }
  }

  async syncSchedule(): Promise<void> {
    if (this.disposed) {
      return
    }
    await this.scheduler.sync()
  }

  hasActivePipelinesForSession(sessionId: string): boolean {
    return this.engine.hasActivePipelinesForSession(sessionId)
  }

  getBoundBotIdForSession(sessionId: string): string | null {
    return this.engine.getBoundBotIdForSession(sessionId)
  }

  isIsolatedWorktreeSession(sessionId: string): boolean {
    return this.engine.isIsolatedWorktreeSession(sessionId)
  }

  async findActiveStepBySession(sessionId: string): Promise<PelagoPipelineStepExecution | null> {
    if (!(await this.hasActiveStore())) {
      return null
    }
    return this.store().findActiveStepExecutionBySession(sessionId)
  }

  async findLatestStepBySession(sessionId: string): Promise<PelagoPipelineSessionStepLookup> {
    if (this.disposed) {
      return { kind: 'unreadable' }
    }
    try {
      if (!(await this.hasActiveStore())) {
        return { kind: 'none' }
      }
      const step = await this.store().findLatestStepExecutionBySession(sessionId)
      return step ? { kind: 'found', step } : { kind: 'none' }
    } catch {
      return { kind: 'unreadable' }
    }
  }

  /** Nothing starts there by itself again, also after a restart. */
  listStoppedStepChats = async (since: number) =>
    (await this.hasActiveStore()) ? this.store().listStoppedStepChats(since) : []

  async isSessionActiveInPipelineRun(sessionId: string, runId: string): Promise<boolean> {
    if (!(await this.hasActiveStore())) {
      return false
    }
    const step = await this.store().findActiveStepExecutionBySessionAndRun(sessionId, runId)
    return step !== null
  }

  async listDefinitions(enabledOnly = false): Promise<PelagoPipelineDefinition[]> {
    return (await this.hasActiveStore()) ? this.store().listDefinitions(enabledOnly) : []
  }

  async getDefinition(pipelineId: string): Promise<PelagoPipelineDefinition | null> {
    return (await this.hasActiveStore()) ? this.store().getDefinition(pipelineId) : null
  }

  /** What this run runs: a trial's own copy, else the saved version. */
  async getDefinitionForRun(runId: string): Promise<PelagoPipelineDefinition | null> {
    return (await this.hasActiveStore()) ? this.store().getDefinitionForRun(runId) : null
  }

  async listDrafts(): Promise<PelagoWorkflowDraft[]> {
    return (await this.hasActiveStore()) ? this.store().listDrafts() : []
  }

  async getDraft(pipelineId: string): Promise<PelagoWorkflowDraft | null> {
    return (await this.hasActiveStore()) ? this.store().getDraft(pipelineId) : null
  }

  /** An employee who left cannot answer for the plans they made. */
  async onBotDeleted(botId: string): Promise<void> {
    if ((await this.hasActiveStore()) && (await this.store().endDraftsOfBot(botId)) > 0) {
      this.deps.notify()
    }
  }

  async listRuns(filter?: PelagoPipelineRunsListFilter): Promise<PelagoPipelineRun[]> {
    return (await this.hasActiveStore()) ? this.store().listRuns(filter) : []
  }

  async listRunsPage(filter?: PelagoPipelineRunsListFilter): Promise<{ runs: PelagoPipelineRun[]; total: number }> {
    return (await this.hasActiveStore()) ? this.store().listRunsPage(filter) : { runs: [], total: 0 }
  }

  async listRunsKeyset(filter?: PelagoPipelineRunsKeysetFilter): Promise<PelagoPipelineRun[]> {
    return (await this.hasActiveStore()) ? this.store().listRunsKeyset(filter) : []
  }

  async queryBriefingRuns(filter: PelagoBriefingPipelinesFilter): Promise<PelagoBriefingPipelinesResult> {
    return (await this.hasActiveStore())
      ? this.store().queryBriefingRuns(filter)
      : emptyBriefingPipelinesResult()
  }

  async getRun(runId: string): Promise<PelagoPipelineRun | null> {
    return (await this.hasActiveStore()) ? this.store().getRun(runId) : null
  }

  async listStepExecutions(runId: string): Promise<PelagoPipelineStepExecution[]> {
    return (await this.hasActiveStore()) ? this.store().listStepExecutions(runId) : []
  }

  async listTrajectory(runId: string, limit?: number): Promise<PelagoPipelineTrajectoryEvent[]> {
    return (await this.hasActiveStore()) ? this.store().listTrajectory(runId, limit) : []
  }

  async listEvalReports(pipelineId?: string, limit?: number): Promise<PelagoPipelineEvalReport[]> {
    return (await this.hasActiveStore()) ? this.store().listEvalReports(pipelineId, limit) : []
  }

  async getEvalReport(evalId: string): Promise<PelagoPipelineEvalReport | null> {
    return (await this.hasActiveStore()) ? this.store().getEvalReport(evalId) : null
  }

  async recoverStaleEvalReports(
    now = Date.now(),
    reason = 'Host restarted while model-swap evaluation was in progress.'
  ): Promise<number> {
    if (this.disposed || !(await this.hasActiveStore())) {
      return 0
    }
    return recoverStalePipelineEvalReports({
      store: this.store(),
      hasActiveEval: (evalId) => this.evalRunner.hasActiveEval(evalId),
      notify: this.deps.notify,
      now,
      reason
    })
  }

  onBotUnavailable(botId: string, reason: string): void {
    this.engine.onBotUnavailable(botId, reason)
  }

  dispose(): void {
    this.disposed = true
    this.unsubscribeEvents?.()
    this.unsubscribeEvents = null
    this.unsubscribePower?.()
    this.unsubscribePower = null
    this.scheduler.dispose()
    this.evalRunner.dispose()
    this.engine.dispose()
    this.stores.clear()
  }
}

export function createRuntimePelagoPipelines(
  runtime: OrcaRuntimeService,
  db: Pick<BotsDbWorkerClient, 'pipelines'>,
  notify: () => void
): PelagoPipelinesHost {
  return new PelagoPipelinesHost({ db, runtime: () => runtime, notify })
}
