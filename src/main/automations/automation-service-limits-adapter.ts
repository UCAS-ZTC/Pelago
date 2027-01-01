// Compact adapter attached to AutomationService for overlap locks, daily guards, watchdogs, and pass helpers.
import { EMERGENCY_STOP_ONCE_REASON } from '../../shared/automations/automation-emergency-stop'
import type { Automation } from '../../shared/automations/automation-definition'
import { isAutomationOverlapPrevented } from '../../shared/automations/automation-limits'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { AutomationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import type { Store } from '../persistence/loading-store/store'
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
  type ActiveAutomationRunWatchdog,
  type AutomationRunWatchdogDeps
} from './run-history/automation-run-watchdog'
import { abortAutomationRunWatch } from './run-history/automation-run-watch-state'
import { effectiveAutomationForRun } from './automation-trial'
import { settleRunningTrialsForPausedBot } from './automation-trial-lifecycle'
import type { AutomationRunWriter } from './run-history/run-writer'

export class AutomationServiceLimitsAdapter {
  private readonly launchingRunIds = new Set<string>()
  private readonly ownedRunIds = new Set<string>()
  private readonly ownedWatchdogs = new Map<string, ActiveAutomationRunWatchdog>()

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
    this.ownedRunIds.add(runId)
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
      const state = await reader()
      return Boolean(state.stopped || state.unreadable)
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
    this.ownedRunIds.add(run.id)
    if (!this.watchdogDeps) {
      return
    }
    const automation = this.store.listAutomations().find((entry) => entry.id === run.automationId)
    if (!automation) {
      return
    }
    const effective = effectiveAutomationForRun(automation, run)
    const bot = effective.bot ? this.ports?.findBot?.(effective.bot.botId) ?? null : null
    const watchdog = startAutomationRunWatchdog({
      automation: effective,
      run,
      bot,
      deps: this.watchdogDeps
    })
    this.ownedWatchdogs.set(run.id, watchdog)
  }

  /** Runs that were at work when the app closed keep their limits. */
  resumeRunLimits(retained: readonly AutomationRun[]): void {
    retained.filter((run) => run.status === 'dispatched').forEach((run) => this.onRunDispatched(run))
  }

  onRunFinal(runId: string): void {
    this.launchingRunIds.delete(runId)
    this.ownedRunIds.delete(runId)
    this.ownedWatchdogs.get(runId)?.dispose()
    this.ownedWatchdogs.delete(runId)
    getActiveAutomationRunWatchdog(runId)?.dispose()
    abortAutomationRunWatch(runId)
  }

  dispose(): void {
    this.launchingRunIds.clear()
    for (const watchdog of this.ownedWatchdogs.values()) {
      watchdog.dispose()
    }
    this.ownedWatchdogs.clear()
    for (const runId of this.ownedRunIds) {
      abortAutomationRunWatch(runId)
    }
    this.ownedRunIds.clear()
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

export {
  commitAutomationDispatchResult,
  dispatchAutomationRequest,
  recordFailedAutomationLaunch
} from './automation-service-dispatch-helpers'
export {
  describeServiceScheduledRefusal,
  recordRefusedAutomationById
} from './automation-service-trial-run'
