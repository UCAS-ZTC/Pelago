import type { AutomationUsageClient } from '../../shared/backend/backend-service-contract'
import type { Store } from '../persistence/loading-store/store'
import type {
  AutomationDispatchResult,
  AutomationPrecheckResult,
  AutomationRun
} from '../../shared/automations/history/automation-run'
import type { Automation } from '../../shared/automations/automation-definition'
import {
  captureLegacyRunTarget,
  resolveAutomationRunTarget,
  type AutomationRunTargetResult
} from './ownership/run-target-resolution'
import type * as Launch from './launch/automation-launch'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { createCoalescingKeyedRunner } from '../../shared/concurrency/coalescing-keyed-runner'
import { AutomationRunCompletionWatcher } from './observation/run-completion-watcher'
import { holdRestartCatchUp, type RestartCatchUp } from './dispatch/automation-restart-catch-up'
import { createAutomationRunWriter, type AutomationRunWriter } from './run-history/run-writer'
import { reportAutomationScheduleDrift } from './dispatch/schedule-drift-report'
import type { RunTerminalRetention } from './terminal-retention/run-terminal-retention'
import { AutomationWakeGate } from './dispatch/automation-wake-settle'
import type {
  AutomationsChangedPayload,
  PublishAutomationsChanged
} from '../../shared/remote-runtime/session-graph/runtime-client-events'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import {
  latestAutomationEvent,
  runForEvent,
  type AutomationOnceEffects,
  type AutomationTriggerRunContext,
  type EventRunOptions
} from './automation-trigger-runs'
import { createAutomationIdleSchedule } from './automation-idle-schedule'
import type { AutomationServiceOptions } from './automation-service-options'
import {
  AutomationServiceLimitsAdapter,
  commitAutomationDispatchResult,
  dispatchAutomationRequest,
  executeAutomationDuePass,
  recordRefusedAutomationById
} from './automation-service-limits-adapter'
import {
  buildServiceTriggerRunContext,
  launchAutomationRunInLane
} from './automation-deferred-events'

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
    this.runs = createAutomationRunWriter(store, this.publish, (run) => this.onRunSaved?.(run))
    this.limits = new AutomationServiceLimitsAdapter(
      store,
      this.runs,
      opts.limitsGuard,
      opts.watchdog,
      Boolean(opts.terminalObserver)
    )
    this.completionWatcher = opts.terminalObserver
      ? new AutomationRunCompletionWatcher({
          observer: opts.terminalObserver,
          readRun: (automationId, runId) =>
            this.store.listAutomationRuns(automationId).find((entry) => entry.id === runId) ?? null,
          markDispatchResult: (result) => this.markDispatchResult(result),
          isHostQuitting: opts.isHostQuitting
        })
      : null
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

  async runNow(
    automationId: string,
    options?: { allowOverlap?: boolean }
  ): Promise<AutomationRun> {
    const generation = this.dispatchGeneration
    const listed = this.store.listAutomations().find((entry) => entry.id === automationId)
    if (!listed) {
      throw new Error('Automation not found.')
    }
    const automation = captureLegacyRunTarget(this.store, listed, this.allowRemoteHostScheduling)
    await this.limits.assertManualOverlapAllowed(automation, options?.allowOverlap)
    const target = this.resolveTarget(automation)
    const event = latestAutomationEvent(this.store, automation)
    const run = await this.runs.createRun(automation, Date.now(), 'manual', event)
    // The saved pending row is the acknowledgement; the lane owns execution behind earlier launches.
    this.launchInLane(automation, run, target, generation)
    return run
  }

  async runOnceNow(automationId: string): Promise<AutomationRun | null> {
    const listed = this.store.listAutomations().find((entry) => entry.id === automationId)
    if (!listed?.enabled) { return null }
    const automation = captureLegacyRunTarget(this.store, listed, this.allowRemoteHostScheduling)
    const target = this.resolveTarget(automation)
    const run = await this.runs.createRun(automation, Date.now(), 'scheduled')
    this.launchInLane(automation, run, target, this.dispatchGeneration)
    return run
  }

  releaseActiveRunsForBot(botId: string, reason: string): Promise<number> {
    return this.limits.releaseActiveRunsForBot(botId, reason)
  }

  replayDeferredEvents(automationId?: string): Promise<number> {
    return this.limits.replayDeferredEvents((id, event, gate) => this.runForEvent(id, event, gate), automationId)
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
    return recordRefusedAutomationById({ store: this.store, runs: this.runs, automationId, allowRemoteHostScheduling: this.allowRemoteHostScheduling })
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
      result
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
      const emergencyStopped = await this.limits.isEmergencyStopped()
      const catchUp = emergencyStopped ? null : this.restartCatchUp
      if (!emergencyStopped) {
        this.restartCatchUp = null
      }
      await executeAutomationDuePass({
        store: this.store,
        allowRemoteHostScheduling: this.allowRemoteHostScheduling,
        catchUp,
        ctx: this.triggerRunContext(this.wakeGate.takeDelayMs(now, this.tickMs)),
        now,
        isActive: () => !this.stopped && generation === this.dispatchGeneration,
        alert: (automation) => this.onRunNotLaunched?.(automation)
      })
      if (!emergencyStopped && !this.stopped && generation === this.dispatchGeneration) {
        await this.replayDeferredEvents().catch(() => 0)
      }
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
        automation,
        run,
        target
      })
    )
  }
}
