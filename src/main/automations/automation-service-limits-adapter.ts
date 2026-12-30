// Compact adapter attached to AutomationService for overlap locks, daily guards, watchdogs, and pass helpers.
import { EMERGENCY_STOP_ONCE_REASON } from '../../shared/automations/automation-emergency-stop'
import type { Automation } from '../../shared/automations/automation-definition'
import { isAutomationOverlapPrevented } from '../../shared/automations/automation-limits'
import {
  isFinalAutomationRunStatus,
  type AutomationDispatchResult,
  type AutomationPrecheckResult,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import type { AutomationUsageClient } from '../../shared/backend/backend-service-contract'
import type { AutomationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import type { Store } from '../persistence/loading-store/store'
import { runDueAutomations } from './automation-due-runs'
import type { AutomationTriggerRunContext } from './automation-trigger-runs'
import { settleRestartCatchUp, type RestartCatchUp } from './dispatch/automation-restart-catch-up'
import type * as Launch from './launch/automation-launch'
import type { AutomationRunCompletionWatcher } from './observation/run-completion-watcher'
import { clearAutomationDispatchTokens } from './ownership/dispatch-tokens'
import {
  captureLegacyRunTarget,
  type AutomationRunTargetResult
} from './ownership/run-target-resolution'
import { writeAutomationRunUsage } from './run-history/run-usage-collection'
import {
  AutomationOverlapError,
  evaluateScheduledAutomationGuards,
  findLiveActiveAutomationRun,
  releaseActiveAutomationRunsForBot,
  type AutomationGuardTriggerKind,
  type AutomationRunLivenessPorts
} from './run-history/automation-run-limits-guard'
import {
  enqueueDeferredAutomationEvent,
  enqueueDeferredOnceReminder,
  replayPendingDeferredEvents,
  type EventReplayGate
} from './automation-deferred-events'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import {
  getActiveAutomationRunWatchdog,
  startAutomationRunWatchdog,
  type AutomationRunWatchdogDeps
} from './run-history/automation-run-watchdog'
import { effectiveAutomationForRun } from './automation-trial'
import { settleRunningTrialsForPausedBot } from './automation-trial-lifecycle'
import type { AutomationRunWriter } from './run-history/run-writer'

export class AutomationServiceLimitsAdapter {
  private readonly launchingRunIds = new Set<string>()

  constructor(
    private readonly store: Store,
    private readonly runs: AutomationRunWriter,
    private readonly ports?: AutomationRunLivenessPorts,
    private readonly watchdogDeps?: AutomationRunWatchdogDeps,
    private readonly hasTerminalObserver = false,
    private readonly onDefinitionChanged?: () => void
  ) {}

  markRunLaunching(runId: string): void {
    this.launchingRunIds.add(runId)
  }

  unmarkRunLaunching(runId: string): void {
    this.launchingRunIds.delete(runId)
  }

  async assertManualOverlapAllowed(
    automation: Automation,
    allowOverlap?: boolean
  ): Promise<void> {
    if (allowOverlap || !isAutomationOverlapPrevented(automation)) {
      return
    }
    const live = await findLiveActiveAutomationRun({
      store: this.store,
      runs: this.runs,
      automation,
      ports: this.ports,
      isRunLaunching: (runId) => this.launchingRunIds.has(runId),
      hasTerminalObserver: this.hasTerminalObserver
    })
    if (live) {
      throw new AutomationOverlapError(automation, live)
    }
  }

  checkScheduledGuards(
    automation: Automation,
    now: number,
    scheduledFor?: number,
    trigger: AutomationGuardTriggerKind = 'scheduled'
  ): Promise<AutomationRunFailure | null> {
    return evaluateScheduledAutomationGuards({
      store: this.store,
      runs: this.runs,
      automation,
      ports: this.ports,
      now,
      scheduledFor,
      trigger,
      isRunLaunching: (runId) => this.launchingRunIds.has(runId),
      hasTerminalObserver: this.hasTerminalObserver
    })
  }

  enqueueDeferredEvent(
    automation: Automation,
    event: AutomationRunEvent,
    reason: string
  ): Promise<boolean> {
    return enqueueDeferredAutomationEvent(this.ports?.pelagoOrg, automation.id, event, reason)
  }

  enqueueDeferredOnce(automation: Automation, dueAt: number): Promise<boolean> {
    return enqueueDeferredOnceReminder(this.ports?.pelagoOrg, automation, dueAt)
  }

  async isOnceHeldForSequentialReplay(automationId: string): Promise<boolean> {
    const guards = this.ports?.pelagoOrg?.automationGuards
    if (!guards?.listPendingDeferredEventsByReasonPrefix) {
      return false
    }
    try {
      const pending = await guards.listPendingDeferredEventsByReasonPrefix(EMERGENCY_STOP_ONCE_REASON)
      return pending.some((row) => row.automationId === automationId)
    } catch {
      // Fail closed when replay state is unreadable so reminders never stampede concurrently.
      return true
    }
  }

  async isEmergencyStopped(): Promise<boolean> {
    const reader = this.ports?.pelagoOrg?.automationGuards?.readEmergencyStop
    if (!reader) {
      return false
    }
    try {
      return (await reader()).stopped
    } catch {
      return true
    }
  }

  replayDeferredEvents(
    runForEvent: (
      automationId: string,
      event: AutomationRunEvent,
      gate: EventReplayGate
    ) => Promise<AutomationRun | null>,
    automationId?: string
  ): Promise<number> {
    return replayPendingDeferredEvents({
      store: this.store,
      pelagoOrg: this.ports?.pelagoOrg,
      checkEventGuards: (automation, now) =>
        this.checkScheduledGuards(automation, now, undefined, 'event'),
      runForEvent,
      automationId
    })
  }

  async postponeOnce(automation: Automation, nextBy: number): Promise<void> {
    if (!automation.once) {
      return
    }
    this.store.updateAutomation(automation.id, { once: { ...automation.once, by: nextBy } })
    await this.store.flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true })
  }

  onRunDispatched(run: AutomationRun): void {
    this.launchingRunIds.delete(run.id)
    if (!this.watchdogDeps) {
      return
    }
    const automation = this.store.listAutomations().find((entry) => entry.id === run.automationId)
    if (!automation) {
      return
    }
    const effective = effectiveAutomationForRun(automation, run)
    const bot = effective.bot ? this.ports?.findBot?.(effective.bot.botId) ?? null : null
    startAutomationRunWatchdog({ automation: effective, run, bot, deps: this.watchdogDeps })
  }

  /** Runs that were at work when the app closed keep their limits. */
  resumeRunLimits(retained: readonly AutomationRun[]): void {
    retained.filter((run) => run.status === 'dispatched').forEach((run) => this.onRunDispatched(run))
  }

  onRunFinal(runId: string): void {
    this.launchingRunIds.delete(runId)
    getActiveAutomationRunWatchdog(runId)?.dispose()
  }

  async releaseActiveRunsForBot(botId: string, reason: string): Promise<number> {
    const released = await releaseActiveAutomationRunsForBot({
      store: this.store,
      runs: this.runs,
      botId,
      reason,
      cancelSession: this.watchdogDeps?.cancelSession,
      pelagoOrg: this.ports?.pelagoOrg ?? this.watchdogDeps?.pelagoOrg
    })
    const settled = settleRunningTrialsForPausedBot(this.store, botId, reason)
    if (settled.length > 0) {
      await this.store
        .flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true })
        .catch(() => {})
      this.onDefinitionChanged?.()
    }
    return released
  }
}

export async function recordFailedAutomationLaunch(input: {
  store: Store
  run: AutomationRun
  active: boolean
  error: unknown
  isCancelledError: (error: unknown) => boolean
  markDispatchResult: (result: { runId: string; status: 'dispatch_failed'; error: string }) => Promise<unknown>
}): Promise<void> {
  const current = input.store
    .listAutomationRuns(input.run.automationId)
    .find((r) => r.id === input.run.id)
  const unlaunched = current?.status === 'pending' || current?.status === 'dispatching'
  if (unlaunched && input.active && !input.isCancelledError(input.error)) {
    const message = input.error instanceof Error ? input.error.message : String(input.error)
    await input.markDispatchResult({
      runId: input.run.id,
      status: 'dispatch_failed',
      error: message
    })
  }
}

export async function dispatchAutomationRequest(input: {
  store: Store
  runs: AutomationRunWriter
  isActive: () => boolean
  launcher: () => Launch.AutomationLauncher | null
  botDispatcher: Launch.AutomationBotLauncher | null
  chatDispatcher: Launch.AutomationLauncher | null
  resolveTarget: (current: Automation) => AutomationRunTargetResult
  onRunRefused: ((automation: Automation, error: string) => void) | null
  onLaunchTimedOut: () => void
  runPrecheck: () => Promise<AutomationPrecheckResult | null>
  markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
  watchRun: (dispatched: AutomationRun) => void
  onRunDispatched: (dispatched: AutomationRun) => void
  automation: Automation
  run: AutomationRun
  target: AutomationRunTargetResult
}): Promise<AutomationRun> {
  const { requestAutomationDispatch } = await import('./dispatch/automation-dispatch-request')
  return requestAutomationDispatch(
    {
      store: input.store,
      runs: input.runs,
      isActive: input.isActive,
      launcher: input.launcher,
      botDispatcher: input.botDispatcher,
      chatDispatcher: input.chatDispatcher,
      resolveTarget: input.resolveTarget,
      ...(input.onRunRefused ? { onRunRefused: input.onRunRefused } : {}),
      onLaunchTimedOut: input.onLaunchTimedOut,
      runPrecheck: input.runPrecheck,
      markDispatchResult: input.markDispatchResult,
      watchRun: input.watchRun,
      onRunDispatched: input.onRunDispatched
    },
    input.automation,
    input.run,
    input.target
  )
}

export async function executeAutomationDuePass(input: {
  store: Store
  allowRemoteHostScheduling: boolean
  catchUp: RestartCatchUp | null
  ctx: AutomationTriggerRunContext
  now: number
  isActive: () => boolean
  alert: (automation: Automation) => void
}): Promise<void> {
  const pass = {
    ctx: input.ctx,
    now: input.now,
    isActive: input.isActive,
    captureTarget: (listed: Automation) =>
      captureLegacyRunTarget(input.store, listed, input.allowRemoteHostScheduling),
    alert: input.alert
  }
  await settleRestartCatchUp(input.catchUp, pass)
  await runDueAutomations(pass)
}

export async function commitAutomationDispatchResult(input: {
  store: Store
  runs: AutomationRunWriter
  limits: AutomationServiceLimitsAdapter
  completionWatcher: AutomationRunCompletionWatcher | null
  claudeUsage: AutomationUsageClient | null
  codexUsage: AutomationUsageClient | null
  result: AutomationDispatchResult
  onDefinitionChanged?: () => void
}): Promise<AutomationRun> {
  const { run, committed } = await input.runs.commitRun(input.result)
  if (!committed) {
    return run
  }
  clearAutomationDispatchTokens(run.automationId, run.id)
  if (!isFinalAutomationRunStatus(run.status)) {
    if (run.status === 'dispatched') {
      input.completionWatcher?.watch(run)
      input.limits.onRunDispatched(run)
    }
    return run
  }
  input.completionWatcher?.forget(run.id)
  input.limits.onRunFinal(run.id)
  // Duplicate completion effects must not recalculate usage with a later attribution window.
  if (run.usage) {
    return run
  }
  return await writeAutomationRunUsage({
    store: input.store,
    runs: input.runs,
    run,
    claudeUsage: input.claudeUsage,
    codexUsage: input.codexUsage
  })
}

export {
  describeServiceScheduledRefusal,
  recordRefusedAutomationById
} from './automation-service-trial-run'
