// Resume schedule-advancement and held-work discard helpers for Global Automation Emergency Stop.
import type { Automation } from '../../../shared/automations/automation-definition'
import { EMERGENCY_STOP_ONCE_REASON } from '../../../shared/automations/automation-emergency-stop'
import { onceDueAt } from '../../../shared/automation-once'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { enqueueDeferredOnceReminder } from '../automation-deferred-events'
import {
  collectEmergencyStopHeldWork,
  readRuntimeEmergencyStopState,
  type CollectedHeldEmergencyWork
} from './automation-emergency-stop-gate'

type AutomationScheduleStoreSlice = {
  listAutomations?: () => readonly Automation[]
  advanceAutomationNextRuns?: (ids: ReadonlySet<string>, now?: number) => number
  advanceAutomationNextRun?: (id: string, now?: number) => unknown
  deleteAutomation?: (id: string) => unknown
  flushPendingOrThrowAsync?: (opts?: {
    drainToStableGeneration?: boolean
    trackedOnly?: boolean
  }) => Promise<void>
}

/** Advances repeating schedules past `now` on resume so missed slots during the stop never catch up. */
export async function advanceRepeatingSchedulesOnResume(
  runtime: OrcaRuntimeService,
  now = Date.now()
): Promise<void> {
  const store = runtime.requireStore?.() as AutomationScheduleStoreSlice | undefined
  const automations = store?.listAutomations?.() ?? runtime.listAutomations?.() ?? []
  const dueRecurringIds = new Set<string>()
  for (const auto of automations) {
    if (auto.enabled && !auto.once && auto.nextRunAt <= now) {
      dueRecurringIds.add(auto.id)
    }
  }
  if (dueRecurringIds.size > 0 && store) {
    if (typeof store.advanceAutomationNextRuns === 'function') {
      store.advanceAutomationNextRuns(dueRecurringIds, now)
    } else if (typeof store.advanceAutomationNextRun === 'function') {
      for (const id of dueRecurringIds) {
        store.advanceAutomationNextRun(id, now)
      }
    }
    if (typeof store.flushPendingOrThrowAsync === 'function') {
      await store
        .flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true })
        .catch(() => {})
    }
  }
  await runtime.pelagoPipelines?.scheduler?.skipMissedOnResume?.(now).catch(() => {})
  await runtime.pelagoDesktopBriefing?.skipMissedOnResume?.(now).catch(() => {})
  await runtime.imBridge?.skipMissedBriefingsOnResume?.(now).catch(() => {})
}

/** Discards all held events and overdue one-shot reminders when the owner picks "Skip them" on resume. */
export async function discardEmergencyStopHeldWork(
  runtime: OrcaRuntimeService,
  held?: CollectedHeldEmergencyWork,
  now = Date.now()
): Promise<number> {
  const work = held ?? (await collectEmergencyStopHeldWork(runtime, now))
  const ids = work.deferredRows.map((row) => row.id)
  if (ids.length > 0 && runtime.pelagoOrg?.automationGuards?.markDeferredEventsReplayedByIds) {
    await runtime.pelagoOrg.automationGuards.markDeferredEventsReplayedByIds(ids).catch(() => 0)
  }
  const store = runtime.requireStore?.() as AutomationScheduleStoreSlice | undefined
  const onceIdsToRemove = new Set<string>(work.overdueOnceAutomations.map((a) => a.id))
  for (const row of work.deferredRows) {
    if (row.reason === EMERGENCY_STOP_ONCE_REASON) {
      onceIdsToRemove.add(row.automationId)
    }
  }
  for (const automationId of onceIdsToRemove) {
    store?.deleteAutomation?.(automationId)
  }
  if (onceIdsToRemove.size > 0 && typeof store?.flushPendingOrThrowAsync === 'function') {
    await store
      .flushPendingOrThrowAsync({ drainToStableGeneration: false, trackedOnly: true })
      .catch(() => {})
  }
  return work.heldCount
}

/**
 * Persists every overdue one-shot reminder into `pelago_automation_deferred_events` BEFORE clearing
 * the stopped flag so `runOnceDue` cannot race with sequential replay and restarts never lose them.
 */
export async function persistOverdueOnceRemindersBeforeResume(
  runtime: OrcaRuntimeService,
  held: CollectedHeldEmergencyWork,
  now = Date.now()
): Promise<void> {
  if (held.overdueOnceAutomations.length === 0) {
    return
  }
  for (const auto of held.overdueOnceAutomations) {
    const dueAt = onceDueAt(auto) ?? now
    await enqueueDeferredOnceReminder(runtime.pelagoOrg, auto, dueAt)
  }
}

/** Delivers any automatic-session model subrun results held back while stopped. */
export async function deliverHeldAutomaticModelSubrunsOnResume(
  runtime: OrcaRuntimeService
): Promise<void> {
  try {
    const { deliverHeldModelSubrunsOnResume } = await import(
      '../../bots/pelago-model-routing/pelago-model-subrun-wake'
    )
    await deliverHeldModelSubrunsOnResume(runtime)
  } catch (error: unknown) {
    console.warn('[automations] failed to deliver held model subruns on resume:', error)
  }
}

/** Resumes persisted sequential held-work replay on startup if a previous process exited mid-replay. */
export async function resumePersistedEmergencyStopReplayOnStartup(
  runtime: OrcaRuntimeService,
  replayFn: (rt: OrcaRuntimeService) => Promise<number>
): Promise<number> {
  const state = await readRuntimeEmergencyStopState(runtime)
  if (state.stopped || state.unreadable || !state.replayingHeld) {
    return 0
  }
  const held = await collectEmergencyStopHeldWork(runtime)
  if (held.heldCount === 0) {
    await runtime.pelagoOrg?.automationGuards?.setEmergencyStopReplaying?.(false).catch(() => {})
    return 0
  }
  return replayFn(runtime)
}
