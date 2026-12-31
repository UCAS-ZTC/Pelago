// Persisted deferred-event helpers and FIFO replay coordinator for paused / cost-capped event automations.
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import {
  EMERGENCY_STOP_ONCE_REASON,
  isEmergencyStopDeferredReason
} from '../../shared/automations/automation-emergency-stop'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { AutomationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'
import type { PelagoOrgHost } from '../bots/pelago-org/pelago-org-host'
import type { Store } from '../persistence/loading-store/store'

import type { AutomationTriggerRunContext } from './automation-trigger-runs'
import type { AutomationRunTargetResult } from './ownership/run-target-resolution'
import type { AutomationRunWriter } from './run-history/run-writer'
import type { AutomationServiceLimitsAdapter } from './automation-service-limits-adapter'
import {
  describeServiceScheduledRefusal,
  recordFailedAutomationLaunch
} from './automation-service-limits-adapter'
import { AutomationDispatchCancelledError } from './dispatch/automation-dispatch-cancelled-error'

export function launchAutomationRunInLane(input: {
  store: Store
  limits: AutomationServiceLimitsAdapter
  run: AutomationRun
  isActive: () => boolean
  afterCreate?: () => Promise<unknown>
  dispatch: () => Promise<unknown>
  markDispatchResult: (result: {
    runId: string
    status: 'dispatch_failed'
    error: string
  }) => Promise<unknown>
}): void {
  input.limits.markRunLaunching(input.run.id)
  void (async () => {
    try {
      await input.afterCreate?.()
      await input.dispatch()
    } finally {
      input.limits.unmarkRunLaunching(input.run.id)
    }
  })()
    .catch((error: unknown) =>
      recordFailedAutomationLaunch({
        store: input.store,
        run: input.run,
        active: input.isActive(),
        error,
        isCancelledError: (err) => err instanceof AutomationDispatchCancelledError,
        markDispatchResult: input.markDispatchResult
      })
    )
    .catch((writeError: unknown) =>
      console.error('[automations] could not record a failed launch', writeError)
    )
}

export function buildServiceTriggerRunContext(input: {
  store: Store
  runs: AutomationRunWriter
  limits: AutomationServiceLimitsAdapter
  wakeGateDelayMs: number
  hasRepoLauncher: boolean
  hasBotDispatcher: boolean
  once: AutomationTriggerRunContext['once']
  inLane: AutomationTriggerRunContext['inLane']
  resolveTarget: AutomationTriggerRunContext['resolveTarget']
  dispatch: AutomationTriggerRunContext['dispatch']
  launch: AutomationTriggerRunContext['launch']
  onDefinitionChanged: () => void
}): AutomationTriggerRunContext {
  return {
    store: input.store,
    runs: input.runs,
    wakeGateDelayMs: input.wakeGateDelayMs,
    inLane: input.inLane,
    describeRefusal: (target: AutomationRunTargetResult) =>
      describeServiceScheduledRefusal({
        store: input.store,
        hasRepoLauncher: input.hasRepoLauncher,
        hasBotDispatcher: input.hasBotDispatcher,
        target
      }),
    isEmergencyStopped: () => input.limits.isEmergencyStopped(),
    checkScheduledGuards: (automation, now, scheduledFor, trigger) =>
      input.limits.checkScheduledGuards(automation, now, scheduledFor, trigger),
    enqueueDeferredEvent: (automation, event, reason) =>
      input.limits.enqueueDeferredEvent(automation, event, reason),
    enqueueDeferredOnce: (automation, dueAt) =>
      input.limits.enqueueDeferredOnce(automation, dueAt),
    isOnceHeldForSequentialReplay: (automationId) =>
      input.limits.isOnceHeldForSequentialReplay(automationId),
    postponeOnce: async (automation, nextBy) => {
      await input.limits.postponeOnce(automation, nextBy)
      input.onDefinitionChanged()
    },
    resolveTarget: input.resolveTarget,
    dispatch: input.dispatch,
    launch: input.launch,
    once: input.once
  }
}

export const DEFERRED_EVENT_SKIP_ERROR_CODES: ReadonlySet<string> = new Set([
  'needsOwnerPausedToday',
  'botPausedToday',
  'dailyCostCapReached',
  'guardStateUnavailable',
  'costLedgerUnavailable',
  'emergencyStop',
  'emergencyStopUnreadable'
])

export function isDeferredEventSkipRun(
  run: Pick<AutomationRun, 'status' | 'errorCode'>
): boolean {
  return (
    run.status === 'skipped_unavailable' &&
    typeof run.errorCode === 'string' &&
    DEFERRED_EVENT_SKIP_ERROR_CODES.has(run.errorCode)
  )
}

export type EventReplayGate = {
  replayDeferred: true
  claimReplay: () => Promise<boolean>
}

/** Whether the event is kept for later; false when nothing could be written. */
export async function enqueueDeferredAutomationEvent(
  pelagoOrg: Pick<PelagoOrgHost, 'automationGuards'> | undefined,
  automationId: string,
  event: AutomationRunEvent,
  reason: string
): Promise<boolean> {
  if (!pelagoOrg?.automationGuards?.enqueueDeferredEvent) {
    return false
  }
  return await pelagoOrg.automationGuards
    .enqueueDeferredEvent({
      automationId,
      eventKey: event.key,
      eventJson: JSON.stringify(event),
      reason
    })
    .then(() => true)
    .catch((error: unknown) => {
      console.warn('[automations] failed to persist deferred event:', error)
      return false
    })
}

/** Persists an overdue one-shot reminder held during global emergency stop without deleting it. */
export async function enqueueDeferredOnceReminder(
  pelagoOrg: Pick<PelagoOrgHost, 'automationGuards'> | undefined,
  automation: Pick<Automation, 'id' | 'name'>,
  dueAt: number
): Promise<boolean> {
  if (!pelagoOrg?.automationGuards?.enqueueDeferredEvent) {
    return false
  }
  return await pelagoOrg.automationGuards
    .enqueueDeferredEvent({
      automationId: automation.id,
      eventKey: `once:${automation.id}:${dueAt}`,
      eventJson: JSON.stringify({
        kind: 'once',
        automationId: automation.id,
        automationName: automation.name,
        dueAt
      }),
      reason: EMERGENCY_STOP_ONCE_REASON
    })
    .then(() => true)
    .catch((error: unknown) => {
      console.warn('[automations] failed to persist deferred one-shot reminder:', error)
      return false
    })
}

/**
 * Replays pending deferred events in arrival order, once each, skipping automations whose
 * pause/cost guard is still active (preserving order for later replay).
 */
export async function replayPendingDeferredEvents(input: {
  store: Pick<Store, 'listAutomations'>
  pelagoOrg?: Pick<PelagoOrgHost, 'automationGuards'>
  checkEventGuards: (automation: Automation, now: number) => Promise<AutomationRunFailure | null>
  runForEvent: (
    automationId: string,
    event: AutomationRunEvent,
    gate: EventReplayGate
  ) => Promise<AutomationRun | null>
  automationId?: string
}): Promise<number> {
  const guards = input.pelagoOrg?.automationGuards
  if (!guards?.listPendingDeferredEvents || !guards?.markDeferredEventReplayed) {
    return 0
  }
  const pending = await guards.listPendingDeferredEvents(input.automationId).catch(() => [])
  if (pending.length === 0) {
    return 0
  }
  const blockedAutomations = new Set<string>()
  let replayed = 0

  for (const row of pending) {
    // Emergency-stop held items are replayed or discarded ONLY by explicit owner choice on resume.
    if (isEmergencyStopDeferredReason(row.reason)) {
      continue
    }
    if (blockedAutomations.has(row.automationId)) {
      continue
    }
    const automation = input.store
      .listAutomations()
      .find((entry) => entry.id === row.automationId)
    // Switched off by the owner: what waited is dropped, or it would all run weeks later when switched on again.
    if (!automation?.enabled) {
      await guards.markDeferredEventReplayed(row.id).catch(() => false)
      continue
    }
    const guardFailure = await input.checkEventGuards(automation, Date.now())
    if (guardFailure) {
      blockedAutomations.add(row.automationId)
      continue
    }
    let parsed: AutomationRunEvent
    try {
      parsed = JSON.parse(row.eventJson) as AutomationRunEvent
    } catch {
      await guards.markDeferredEventReplayed(row.id).catch(() => false)
      continue
    }
    let claimed = false
    const run = await input.runForEvent(row.automationId, parsed, {
      replayDeferred: true,
      claimReplay: async () => {
        const ok = await guards.markDeferredEventReplayed(row.id).catch(() => false)
        if (ok) {
          claimed = true
        }
        return ok
      }
    })
    if (claimed && run) {
      replayed += 1
    } else if (!run) {
      blockedAutomations.add(row.automationId)
    }
  }
  return replayed
}
