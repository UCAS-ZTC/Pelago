// Keeps one bot's missed runs from all starting at once when the computer wakes or Pelago starts.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRunStatus } from '../../../shared/automations/history/automation-run'
import { SCHEDULED_START_WINDOW_MS } from '../../../shared/automations/scheduling/automation-schedule-spread'
import type { AutomationTriggerRunContext } from '../automation-trigger-runs'
import { LATE_START_TOLERANCE_MS, missedBeyondGrace } from './dispatch-refusal'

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
 * Whether a late run waits because its bot started another late run a moment ago. It stays due, so a
 * later tick starts it. A run on time never waits, and neither does one that would be past its grace
 * once the gap is over: waiting would lose it.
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
  const gapEndsAt = catchUpGapEnd(ctx.store, automation.id, botId, now)
  return (
    gapEndsAt !== null &&
    !missedBeyondGrace({
      automation,
      scheduledFor,
      // The tolerance is left for the tick that comes after the gap, and the wake gate's credit is
      // for this tick alone.
      now: gapEndsAt + LATE_START_TOLERANCE_MS,
      wakeGateDelayMs: 0,
      spreadMs: ctx.store.getAutomationScheduleSpreadMs(automation, scheduledFor)
    })
  )
}

/** When the gap after the bot's last late start ends; null when none is open. Runs on time are no catch-up. */
function catchUpGapEnd(
  store: AutomationTriggerRunContext['store'],
  automationId: string,
  botId: string,
  now: number
): number | null {
  const lateStarts = store
    .listAutomations()
    .filter((other) => other.id !== automationId && other.bot?.botId === botId)
    .flatMap((other) => store.listAutomationRuns(other.id))
    .filter(
      (run) =>
        run.trigger === 'scheduled' &&
        !NEVER_RAN.has(run.status) &&
        run.createdAt - run.scheduledFor > SCHEDULED_START_WINDOW_MS &&
        now - run.createdAt < CATCH_UP_SPACING_MS
    )
    .map((run) => run.createdAt)
  return lateStarts.length > 0 ? Math.max(...lateStarts) + CATCH_UP_SPACING_MS : null
}
