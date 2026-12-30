// Resume schedule-advancement and held-work discard helpers for Global Automation Emergency Stop.
import type { Automation } from '../../../shared/automations/automation-definition'
import { EMERGENCY_STOP_ONCE_REASON } from '../../../shared/automations/automation-emergency-stop'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  collectEmergencyStopHeldWork,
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
