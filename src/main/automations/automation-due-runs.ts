// One scheduler tick: each automation whose time came, a wait at its deadline or expiry included.
import type { Automation } from '../../shared/automations/automation-definition'
import { deferOnceByOneDay } from '../../shared/automations/automation-limits'
import { onceClaimed, onceDueAt, onceRunFinished } from '../../shared/automation-once'
import { AutomationDispatchCancelledError } from './dispatch/automation-dispatch-cancelled-error'
import { holdsForCatchUpSpacing } from './dispatch/catch-up-spacing'
import { recordUnevaluableAutomation } from './dispatch/dispatch-refusal'
import {
  runScheduledOccurrence,
  type AutomationTriggerRunContext
} from './automation-trigger-runs'

/** Runs what is due, in list order; a malformed one never stops the rest. */
export async function runDueAutomations(input: {
  ctx: AutomationTriggerRunContext
  now: number
  /** False once the service stops or restarts; nothing more starts. */
  isActive: () => boolean
  captureTarget: (listed: Automation) => Automation
}): Promise<void> {
  const { ctx, now } = input
  for (const automation of ctx.store.listAutomations()) {
    if (!input.isActive()) {
      break
    }
    if (automation.once && (await removeFinishedWait(ctx, automation.id))) {
      continue
    }
    if (
      !automation.enabled ||
      !automationIsDue(automation, now, (occurrence) =>
        ctx.store.getAutomationScheduleSpreadMs(automation, occurrence)
      )
    ) {
      continue
    }
    try {
      if (!automation.once && holdsForCatchUpSpacing(ctx, automation, now)) {
        continue
      }
      await (automation.once
        ? runOnceDue(ctx, automation.id, now)
        : runScheduledOccurrence(ctx, input.captureTarget(automation), now))
    } catch (error) {
      if (
        !(error instanceof AutomationDispatchCancelledError) &&
        input.isActive() &&
        ctx.store.listAutomations().some((current) => current.id === automation.id)
      ) {
        await recordUnevaluableAutomation({ runs: ctx.runs, automation, error })
      }
    }
  }
}

/** A wait's deadline is the exact time its owner named; only a schedule is spread. */
export function automationIsDue(
  automation: Pick<Automation, 'once' | 'createdAt' | 'nextRunAt'>,
  now: number,
  spreadMs: (occurrence: number) => number
): boolean {
  const onceDue = onceDueAt(automation)
  if (onceDue !== null) {
    return onceDue <= now
  }
  return automation.nextRunAt <= now && automation.nextRunAt + spreadMs(automation.nextRunAt) <= now
}

/** A wait goes once its one run has finished, however it ended; true when it went. */
async function removeFinishedWait(
  ctx: AutomationTriggerRunContext,
  automationId: string
): Promise<boolean> {
  if (!ctx.once || !onceRunFinished(ctx.store.listAutomationRuns(automationId))) {
    return false
  }
  try {
    return await ctx.inLane(automationId, async () => {
      if (!ctx.store.listAutomations().some((entry) => entry.id === automationId)) {
        return true
      }
      if (!onceRunFinished(ctx.store.listAutomationRuns(automationId))) {
        return false
      }
      await ctx.once?.remove(automationId)
      return true
    })
  } catch (error) {
    console.warn('[automations] could not remove a finished wait:', error)
    return false
  }
}

/**
 * A wait at its deadline runs once, knowing the deadline came first; one with no deadline expires
 * unrun. Claimed in the automation's lane, so an event admitted there first wins and this starts nothing.
 */
export async function runOnceDue(
  ctx: AutomationTriggerRunContext,
  automationId: string,
  now: number
): Promise<void> {
  const admitted = await ctx.inLane(automationId, async () => {
    const automation = ctx.store.listAutomations().find((entry) => entry.id === automationId)
    const dueAt = automation ? onceDueAt(automation) : null
    if (
      !automation?.enabled ||
      dueAt === null ||
      dueAt > now ||
      onceClaimed(ctx.store.listAutomationRuns(automationId))
    ) {
      return null
    }
    if (automation.once?.by === undefined) {
      await ctx.once?.expire(automation)
      return null
    }
    // Overdue one-shot reminders held from an emergency stop must only fire one by one through sequential replay.
    if (ctx.isOnceHeldForSequentialReplay && (await ctx.isOnceHeldForSequentialReplay(automation.id))) {
      return null
    }
    if (ctx.isEmergencyStopped && (await ctx.isEmergencyStopped())) {
      await ctx.enqueueDeferredOnce?.(automation, dueAt)
      return null
    }
    const target = ctx.resolveTarget(automation)
    const refusal = await ctx.describeRefusal(target)
    // A refused deadline run claims nothing, so the next tick tries again.
    if (refusal && (await ctx.runs.repeatSkip(automationId, refusal.error, dueAt))) {
      return null
    }
    if (!refusal && ctx.checkScheduledGuards) {
      // Overlap & needs_owner do not apply to one-shot tasks; bot pause / daily cap postpone by +1 day
      // instead of writing a final skipped_unavailable row that would delete the reminder.
      // Global emergency stop holds the reminder untouched and records it in deferred events for resume.
      const guardFailure = await ctx.checkScheduledGuards(automation, now, undefined, 'once')
      if (guardFailure) {
        if (
          guardFailure.errorCode === 'emergencyStop' ||
          guardFailure.errorCode === 'emergencyStopUnreadable'
        ) {
          await ctx.enqueueDeferredOnce?.(automation, dueAt)
          return null
        }
        if (
          (guardFailure.errorCode === 'botPausedToday' ||
            guardFailure.errorCode === 'dailyCostCapReached') &&
          automation.once?.by !== undefined
        ) {
          const nextBy = deferOnceByOneDay(automation.once.by, automation.timezone)
          await ctx.postponeOnce?.(automation, nextBy)
        }
        return null
      }
    }
    const run = await ctx.runs.createRun(automation, dueAt, 'scheduled')
    return { automation, run, target }
  })
  if (admitted) {
    await ctx.dispatch(admitted.automation, admitted.run, admitted.target)
  }
}
