import type { AutomationUsageClient } from '../../shared/backend/backend-service-contract'
import type { Store } from '../persistence/loading-store/store'
import type {
  AutomationDispatchResult,
  AutomationPrecheckResult,
  AutomationRun
} from '../../shared/automations/history/automation-run'
import type { Automation } from '../../shared/automations/automation-definition'
import {
  resolveAutomationRunTarget,
  type AutomationRunTargetResult
} from './ownership/run-target-resolution'
import type * as Launch from './launch/automation-launch'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { createCoalescingKeyedRunner } from '../../shared/concurrency/coalescing-keyed-runner'
import type { AutomationRunCompletionWatcher } from './observation/run-completion-watcher'
import { holdRestartCatchUp, type RestartCatchUp } from './dispatch/automation-restart-catch-up'
import type { AutomationRunWriter } from './run-history/run-writer'
import { reportAutomationScheduleDrift } from './dispatch/schedule-drift-report'
import type { RunTerminalRetention } from './terminal-retention/run-terminal-retention'
import { AutomationWakeGate } from './dispatch/automation-wake-settle'
import type {
  AutomationsChangedPayload,
  PublishAutomationsChanged
} from '../../shared/remote-runtime/session-graph/runtime-client-events'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import {
  runForEvent,
  type AutomationOnceEffects,
  type AutomationTriggerRunContext,
  type EventRunOptions
} from './automation-trigger-runs'
import { createAutomationIdleSchedule } from './automation-idle-schedule'
import type { AutomationServiceOptions } from './automation-service-options'
import {
  type AutomationServiceLimitsAdapter,
  commitAutomationDispatchResult,
  dispatchAutomationRequest,
  recordRefusedAutomationById
} from './automation-service-limits-adapter'
import { runGuardedAutomationDuePass } from './emergency-stop/automation-stop-aware-due-pass'
import {
  buildServiceTriggerRunContext,
  launchAutomationRunInLane
} from './automation-deferred-events'
import {
  createAutomationServiceSubsystems,
  type AutomationServiceRunActions
} from './automation-service-trial-run'
import { reconcileInterruptedTrialsOnStartup } from './automation-trial-lifecycle'

const DEFAULT_TICK_MS = 60 * 1000

export class AutomationService {
  private readonly store: Store
  private readonly tickMs: number
  private schedule: ReturnType<typeof createAutomationIdleSchedule> | null = null
  private readonly duePasses = createCoalescingKeyedRunner<void>()
  private stopped = false
  private dispatchGeneration = 0
  private readonly claudeUsage: AutomationUsageClient | null
  private readonly codexUsage: AutomationUsageClient | null
  private readonly allowRemoteHostScheduling: boolean
  private readonly terminalLauncher: Launch.AutomationTerminalLauncher | null
  private readonly botDispatcher: Launch.AutomationBotLauncher | null
  private readonly onRunRefused: ((automation: Automation, error: string) => void) | null
  private readonly onRunNotLaunched: ((automation: Automation) => void) | null
  /** Settled by the first admitted pass: held rows rerun within Grace, stranded owners hear of it. */
  private restartCatchUp: RestartCatchUp | null = null
  private readonly chatDispatcher: Launch.AutomationLauncher | null
  private readonly automationLanes = new Map<string, Promise<void>>()
  /** Shares this service's lanes and tick; `drain` closes unused completed run terminals. */
  readonly runTerminalRetention: RunTerminalRetention | null
  /** A bot's waits: their cards in its Chat, their expiry and removal. */
  once: AutomationOnceEffects | null = null
  /** Other schedules on this tick, such as bots' Look around; called while the scheduler runs. */
  onTick: (() => void) | null = null
  onRunSaved: ((run: AutomationRun) => void) | null = null
  private readonly publish: PublishAutomationsChanged | null
  private readonly runs: AutomationRunWriter
  private readonly limits: AutomationServiceLimitsAdapter
  private readonly runActions: AutomationServiceRunActions
  private readonly completionWatcher: AutomationRunCompletionWatcher | null
  /** Desktop automation traffic holds this lease to defer queued external probes. */
  externalProbePriority: (<T>(run: () => T) => T) | null = null
  readonly wakeGate = new AutomationWakeGate()

  constructor(store: Store, opts: AutomationServiceOptions = {}) {
    this.store = store
    this.tickMs = opts.tickMs ?? DEFAULT_TICK_MS
    this.claudeUsage = opts.claudeUsage ?? null
    this.codexUsage = opts.codexUsage ?? null
    this.allowRemoteHostScheduling = opts.allowRemoteHostScheduling ?? false
    this.terminalLauncher = opts.terminalLauncher ?? null
    this.botDispatcher = opts.botDispatcher ?? null
    this.onRunRefused = opts.onRunRefused ?? null
    this.onRunNotLaunched = opts.onRunNotLaunched ?? null
    this.chatDispatcher = opts.chatDispatcher ?? null
    this.publish = opts.onAutomationsChanged ?? null
    const parts = createAutomationServiceSubsystems({
      store,
      opts,
      allowRemoteHostScheduling: this.allowRemoteHostScheduling,
      currentGeneration: () => this.dispatchGeneration,
      onRunSaved: (run) => this.onRunSaved?.(run),
      onDefinitionChanged: () => this.publishAutomationsChanged({ reason: 'definition' }),
      inLane: (automationId, op) => this.runInAutomationLane(automationId, op),
      resolveTarget: (automation) => this.resolveTarget(automation),
      launchInLane: (automation, run, target, generation) =>
        this.launchInLane(automation, run, target, generation),
      markDispatchResult: (result) => this.markDispatchResult(result)
    })
    this.runs = parts.runs
    this.limits = parts.limits
    this.runActions = parts.runActions
    this.completionWatcher = parts.completionWatcher
    this.runTerminalRetention = opts.runTerminalRetention?.(this) ?? null
  }

  publishAutomationsChanged(payload: AutomationsChangedPayload = {}): void {
    this.schedule?.sync()
    this.publish?.(payload)
  }

  start(): void {
    if (this.schedule) {
      return
    }
    this.stopped = false
    this.schedule = createAutomationIdleSchedule(this.store, this.tickMs, () => {
      this.onTick?.()
      void this.evaluateDueRuns()
      void this.runTerminalRetention?.sweep()
    })
    const { reconciled, catchUp } = holdRestartCatchUp(this.store, Boolean(this.completionWatcher))
    this.restartCatchUp = catchUp
    this.completionWatcher?.reconcileRetainedRuns(reconciled)
    this.limits.resumeRunLimits(reconciled)
    void reconcileInterruptedTrialsOnStartup({
      store: this.store,
      runs: this.runs,
      hasTerminalObserver: Boolean(this.completionWatcher),
      onDefinitionChanged: () => this.publishAutomationsChanged({ reason: 'definition' })
    }).catch((error: unknown) => console.error('[automations] trial startup reconcile failed', error))
    reportAutomationScheduleDrift(this.store.listAutomations())
    if (this.availableLauncher() && this.store.listAutomations().length > 0) {
      void this.evaluateDueRuns()
    }
  }

  stop(): void {
    this.stopped = true
    this.dispatchGeneration += 1
    this.completionWatcher?.dispose()
    this.schedule?.stop()
    this.schedule = null
  }

  runNow(automationId: string, options?: { allowOverlap?: boolean }): Promise<AutomationRun> {
    return this.runActions.runNow(automationId, options)
  }

  runOnceNow(automationId: string): Promise<AutomationRun | null> {
    return this.runActions.runOnceNow(automationId)
  }

  /** Runs one pre-launch trial without enabling the schedule or altering live recurring runs. */
  runTrial(automationId: string, options?: { trialKind?: 'new' | 'edit' }): Promise<AutomationRun> {
    return this.runActions.runTrial(automationId, options)
  }

  /** Stops and marks superseded any in-flight trial run for `automationId`. */
  cancelActiveTrials(automationId: string): Promise<number> {
    return this.runActions.cancelActiveTrials(automationId)
  }

  releaseActiveRunsForBot(botId: string, reason: string): Promise<number> {
    return this.limits.releaseActiveRunsForBot(botId, reason)
  }

  replayDeferredEvents(automationId?: string): Promise<number> {
    return this.limits.replayDeferredEvents(
      (id, event, gate) => this.runForEvent(id, event, gate),
      automationId
    )
  }

  /** Detached so due runs start together; every failure after createRun settles the row. */
  private launchInLane(
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult,
    generation: number,
    afterCreate?: () => Promise<unknown>
  ): void {
    launchAutomationRunInLane({
      store: this.store,
      limits: this.limits,
      run,
      isActive: () => !this.stopped && generation === this.dispatchGeneration,
      afterCreate,
      dispatch: () => this.requestDispatch(automation, run, target, generation),
      markDispatchResult: (result) => this.markDispatchResult(result)
    })
  }

  /** One run per source event; null when the automation no longer takes it (removed, paused, trigger gone). */
  runForEvent(automationId: string, event: AutomationRunEvent, gate?: EventRunOptions) {
    return runForEvent(this.triggerRunContext(), automationId, event, gate)
  }

  recordRefusedRun(automationId: string): Promise<void> {
    return this.runActions.recordRefusedRun(automationId)
  }

  async runPrecheck(automationId: string, runId: string): Promise<AutomationPrecheckResult | null> {
    const { runAutomationRequestPrecheck } = await import('./dispatch/automation-dispatch-request')
    return runAutomationRequestPrecheck(this.store, automationId, runId, (automation) =>
      this.resolveTarget(automation)
    )
  }

  markDispatchResult(result: AutomationDispatchResult): Promise<AutomationRun> {
    return commitAutomationDispatchResult({
      store: this.store,
      runs: this.runs,
      limits: this.limits,
      completionWatcher: this.completionWatcher,
      claudeUsage: this.claudeUsage,
      codexUsage: this.codexUsage,
      result,
      onDefinitionChanged: () => this.publishAutomationsChanged({ reason: 'definition' })
    })
  }

  /** A tick during a pass queues one more pass at that tick's time; later ticks replace it, so a pass spanning two or more ticks catches up only the newest one. */
  private evaluateDueRuns(): Promise<void> {
    const now = Date.now()
    return this.duePasses('due', 'due', async () => {
      if (this.stopped || !this.wakeGate.admits(this.store)) {
        return
      }
      const generation = this.dispatchGeneration
      if (this.availableLauncher()) {
        this.completionWatcher?.markTerminalSurfaceReady()
      }
      await runGuardedAutomationDuePass({
        store: this.store,
        allowRemoteHostScheduling: this.allowRemoteHostScheduling,
        isEmergencyStopped: () => this.limits.isEmergencyStopped(),
        takeRestartCatchUp: () => {
          const pending = this.restartCatchUp
          this.restartCatchUp = null
          return pending
        },
        ctx: this.triggerRunContext(this.wakeGate.takeDelayMs(now, this.tickMs)),
        now,
        isActive: () => !this.stopped && generation === this.dispatchGeneration,
        alert: (automation) => this.onRunNotLaunched?.(automation),
        replayDeferredEvents: () => this.replayDeferredEvents()
      })
    }).catch((error: unknown) => console.error('[automations] scheduler pass failed', error))
  }

  /** Captures the dispatch generation, so a stop() while it waits cancels the launch. */
  private triggerRunContext(wakeGateDelayMs = 0): AutomationTriggerRunContext {
    const generation = this.dispatchGeneration
    return buildServiceTriggerRunContext({
      store: this.store,
      runs: this.runs,
      limits: this.limits,
      wakeGateDelayMs,
      hasRepoLauncher: Boolean(this.availableLauncher()),
      hasBotDispatcher: Boolean(this.botDispatcher),
      once: this.once,
      inLane: (automationId, operation) => this.runInAutomationLane(automationId, operation),
      resolveTarget: (automation) => this.resolveTarget(automation),
      dispatch: (automation, run, target) =>
        this.requestDispatch(automation, run, target, generation),
      launch: (automation, run, target, afterCreate) =>
        this.launchInLane(automation, run, target, generation, afterCreate),
      onDefinitionChanged: () => this.publishAutomationsChanged({ reason: 'definition' })
    })
  }

  private resolveTarget(automation: Automation): AutomationRunTargetResult {
    return resolveAutomationRunTarget(this.store, automation, {
      allowRemoteHostScheduling: this.allowRemoteHostScheduling
    })
  }

  /** The terminal launcher, while a window graph can hold run terminals. */
  private availableLauncher(): Launch.AutomationLauncher | null {
    return this.terminalLauncher?.available() ? this.terminalLauncher.launch : null
  }

  /** Serialize dispatch and retention per automation until launch, without holding the lane during agent work. */
  runInAutomationLane<T>(automationId: string, operation: () => Promise<T>): Promise<T> {
    return runKeyedSerializedOperation(this.automationLanes, automationId, operation)
  }

  private requestDispatch(
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult,
    generation: number
  ): Promise<AutomationRun> {
    return this.runInAutomationLane(automation.id, () =>
      dispatchAutomationRequest({
        store: this.store,
        runs: this.runs,
        isActive: () => !this.stopped && generation === this.dispatchGeneration,
        launcher: () => this.availableLauncher(),
        botDispatcher: this.botDispatcher,
        chatDispatcher:
          this.allowRemoteHostScheduling || this.availableLauncher() ? this.chatDispatcher : null,
        resolveTarget: (current) => this.resolveTarget(current),
        onRunRefused: this.onRunRefused,
        onLaunchTimedOut: () => this.onRunNotLaunched?.(automation),
        runPrecheck: () => this.runPrecheck(automation.id, run.id),
        markDispatchResult: (result) => this.markDispatchResult(result),
        watchRun: (dispatched) => this.completionWatcher?.watch(dispatched),
        onRunDispatched: (dispatched) => this.limits.onRunDispatched(dispatched),
        automation,
        run,
        target
      })
    )
  }
}
