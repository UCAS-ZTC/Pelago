// Runtime host wrapper for Pelago SOP Pipelines: zero-idle DB worker guard, event wiring, and cross-step artifact auth.
import { access } from 'node:fs/promises'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineRun,
  PelagoPipelineStepExecution,
  PelagoPipelineTrajectoryEvent
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { subscribeSystemPowerLifecycle } from '../../power/system-power-lifecycle'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { createCronStateFileStore } from './pelago-pipeline-cron-state-store'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { PelagoPipelineEvalRunner } from './pelago-pipeline-eval-runner'
import {
  buildPelagoPipelineEngineDeps,
  forwardBotTurnEventToPipelineEngine
} from './pelago-pipeline-host-engine-deps'
import { PelagoPipelineScheduler } from './pelago-pipeline-scheduler'
import { pelagoPipelinesStoreFile, type PelagoPipelinesRemote } from './pelago-pipelines-ops'
import type { PelagoPipelineRunsListFilter } from './pelago-pipelines-schema'

export class PelagoPipelinesHost {
  private readonly stores = new Map<string, PelagoPipelinesRemote>()
  private disposed = false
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
      listEnabledDefinitions: () => this.listDefinitions(true),
      countActiveRuns: async (pipelineId) =>
        (await this.hasActiveStore()) ? this.store().countActiveRuns(pipelineId) : 0,
      checkApprovalTimeouts: async () =>
        (await this.hasActiveStore())
          ? this.engine.expireTimedOutApprovals()
          : { expiredCount: 0, nextTimeoutAt: null },
      stateStore: createCronStateFileStore(),
      startScheduledRun: (def) =>
        this.engine.startRun({
          pipelineId: def.pipelineId,
          input: def.schedule?.input ?? {},
          worktreeId: def.schedule?.worktreeId ?? null,
          triggerKind: 'schedule',
          provenance: 'owner',
          actsForOwner: true,
          initiatedByBotId: def.ownerBotId
        })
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
    } catch {
      return false
    }
  }

  /** Subscribes to event bus for zero-polling step settlement and recovers interrupted runs lazily. */
  async start(): Promise<void> {
    if (this.disposed) {
      return
    }
    const runtime = this.deps.runtime()
    if (!this.unsubscribeEvents) {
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
    if (await this.hasActiveStore()) {
      await this.engine.recoverInterruptedRuns().catch(() => 0)
      await this.scheduler.sync().catch(() => undefined)
    }
  }

  async syncSchedule(): Promise<void> {
    if (this.disposed) {
      return
    }
    if (await this.hasActiveStore()) {
      await this.scheduler.sync().catch(() => undefined)
    }
  }

  hasActivePipelinesForSession(sessionId: string): boolean {
    return this.engine.hasActivePipelinesForSession(sessionId)
  }

  async findActiveStepBySession(sessionId: string): Promise<PelagoPipelineStepExecution | null> {
    if (!(await this.hasActiveStore())) {
      return null
    }
    return this.store().findActiveStepExecutionBySession(sessionId)
  }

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

  async listRuns(filter?: PelagoPipelineRunsListFilter): Promise<PelagoPipelineRun[]> {
    return (await this.hasActiveStore()) ? this.store().listRuns(filter) : []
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
