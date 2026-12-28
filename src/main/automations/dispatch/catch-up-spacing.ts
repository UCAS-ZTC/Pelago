// Keeps one bot's missed runs from all starting at once when the computer wakes or Pelago starts.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRunStatus } from '../../../shared/automations/history/automation-run'
import { SCHEDULED_START_WINDOW_MS } from '../../../shared/automations/scheduling/automation-schedule-spread'
import type { AutomationTriggerRunContext } from '../automation-trigger-runs'
import { missedBeyondGrace } from './dispatch-refusal'

/** Sites that watch for bursts block an account that posts several batches in one minute. */
export const CATCH_UP_SPACING_MS = 5 * 60 * 1000

/** Rows that started no agent. */
const NEVER_RAN: ReadonlySet<AutomationRunStatus> = new Set([
  'skipped_precheck',
  'skipped_missed',
  'skipped_unavailable',
  'skipped_needs_interactive_auth'
])

/**
 * Whether a late run waits because its bot started another scheduled run a moment ago. It stays due,
 * so a later tick starts it or, once past its grace, records it as missed. A run on time never waits.
 */
export function holdsForCatchUpSpacing(
  ctx: Pick<AutomationTriggerRunContext, 'store' | 'wakeGateDelayMs'>,
  automation: Automation,
  now: number
): boolean {
  const botId = automation.bot?.botId
  const scheduledFor = botId ? ctx.store.getLatestAutomationOccurrence(automation, now) : null
  if (!botId || scheduledFor === null) {
    return false
  }
  if (now - ctx.wakeGateDelayMs - scheduledFor <= SCHEDULED_START_WINDOW_MS) {
    return false
  }
  const spreadMs = ctx.store.getAutomationScheduleSpreadMs(automation, scheduledFor)
  const { wakeGateDelayMs } = ctx
  if (missedBeyondGrace({ automation, scheduledFor, now, wakeGateDelayMs, spreadMs })) {
    return false
  }
  return ctx.store
    .listAutomations()
    .some(
      (other) =>
        other.id !== automation.id &&
        other.bot?.botId === botId &&
        ctx.store
          .listAutomationRuns(other.id)
          .some(
            (run) =>
              run.trigger === 'scheduled' &&
              !NEVER_RAN.has(run.status) &&
              now - run.createdAt < CATCH_UP_SPACING_MS
          )
    )
}
