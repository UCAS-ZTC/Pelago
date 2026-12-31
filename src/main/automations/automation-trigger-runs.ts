import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import type { Store } from '../persistence/loading-store/store'
import type { AutomationRunWriter } from './run-history/run-writer'
import type { AutomationRunTargetResult } from './ownership/run-target-resolution'
import { missedBeyondGrace, recordMissedRun } from './dispatch/dispatch-refusal'
import {
  automationRunFailure,
  type AutomationRunFailure
} from '../../shared/automations/history/automation-run-failure-copy'
import { onceClaimed } from '../../shared/automation-once'
import type { EventReplayGate } from './automation-deferred-events'
import {
  eventRun,
  latestAutomationEvent,
  recordRunInTurn,
  takingAutomation,
  type EventInTurn
} from './automation-event-run-helpers'
import type { AutomationGuardTriggerKind } from './run-history/automation-run-limits-guard'

export { eventRun, latestAutomationEvent, takingAutomation, type EventInTurn }

/** What a wait does beyond a run, whose run row is how its chat shows it ended: its expiry with no
 *  run, and its deletion after the run. */
export type AutomationOnceEffects = {
  /** No deadline, and nothing came: Orca says so and deletes it, starting no agent. */
  expire(automation: Automation): Promise<void>
  /** Its one run has finished. */
  remove(automationId: string): Promise<unknown>
}

export type AutomationTriggerRunContext = {
  store: Pick<
    Store,
    | 'listAutomations'
    | 'listAutomationRuns'
    | 'getLatestAutomationOccurrence'
    | 'getAutomationScheduleSpreadMs'
  > &
    Partial<Pick<Store, 'countEarlierMissedAutomationOccurrences'>>
  runs: AutomationRunWriter
  /** The wait the wake gate imposed before this scheduler pass. */
  wakeGateDelayMs: number
  /** The automation's dispatch lane; the operation must not dispatch itself. */
  inLane<T>(automationId: string, operation: () => Promise<T>): Promise<T>
  describeRefusal(target: AutomationRunTargetResult): Promise<AutomationRunFailure | null>
  /** True when global emergency stop is active or unreadable (fail-closed). */
  isEmergencyStopped?(): Promise<boolean>
  /** Overlap (scheduled only), needs_owner pause, bot daily pause, and daily cost cap checks. */
  checkScheduledGuards?(
    automation: Automation,
    now: number,
    scheduledFor?: number,
    trigger?: AutomationGuardTriggerKind
  ): Promise<AutomationRunFailure | null>
  /** Persists an event deferred by a pause or daily cost cap for ordered replay; false when it could not. */
  enqueueDeferredEvent?(
    automation: Automation,
    event: AutomationRunEvent,
    reason: string
  ): Promise<boolean>
  /** Persists an overdue one-shot reminder held during global emergency stop without deleting it. */
  enqueueDeferredOnce?(automation: Automation, dueAt: number): Promise<boolean>
  /** True when a one-shot reminder is currently owned by the sequential emergency-stop replay queue. */
  isOnceHeldForSequentialReplay?(automationId: string): Promise<boolean>
  /** Postpones a one-shot (`once.by`) deadline to the next calendar day without recording a skip row. */
  postponeOnce?(automation: Automation, nextBy: number): Promise<void>
  resolveTarget(automation: Automation): AutomationRunTargetResult
  dispatch(
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult
  ): Promise<AutomationRun>
  /** Detached so due runs start together; `afterCreate` runs first, ahead of a blocked lane. */
  launch(
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult,
    afterCreate?: () => Promise<unknown>
  ): void
  once: AutomationOnceEffects | null
}

export async function runScheduledOccurrence(
  ctx: AutomationTriggerRunContext,
  automation: Automation,
  now: number
): Promise<void> {
  // Global emergency stop holds repeating schedules silently before grace, refusal, or nextRunAt updates.
  if (ctx.isEmergencyStopped && (await ctx.isEmergencyStopped())) {
    return
  }
  const scheduledFor = ctx.store.getLatestAutomationOccurrence(automation, now)
  let precheckedGuard: AutomationRunFailure | null | undefined
  if (!ctx.isEmergencyStopped && ctx.checkScheduledGuards) {
    precheckedGuard = await ctx.checkScheduledGuards(
      automation,
      now,
      scheduledFor ?? undefined,
      'scheduled'
    )
    if (
      precheckedGuard?.errorCode === 'emergencyStop' ||
      precheckedGuard?.errorCode === 'emergencyStopUnreadable'
    ) {
      return
    }
  }
  if (scheduledFor === null) {
    await ctx.runs.advanceNextRun(automation.id, now)
    return
  }
  const earlierMissedCount =
    ctx.store.countEarlierMissedAutomationOccurrences?.(automation, scheduledFor) ?? 0
  if (
    missedBeyondGrace({
      automation,
      scheduledFor,
      now,
      wakeGateDelayMs: ctx.wakeGateDelayMs,
      spreadMs: ctx.store.getAutomationScheduleSpreadMs(automation, scheduledFor)
    })
  ) {
    await recordMissedRun({
      runs: ctx.runs,
      automation,
      scheduledFor,
      ...(earlierMissedCount > 0 ? { earlierMissedCount } : {})
    })
    await ctx.runs.advanceNextRun(automation.id, now)
    return
  }

  // Fold recurring refusals before creating rows so they do not evict real run history.
  const target = ctx.resolveTarget(automation)
  const refusal = await ctx.describeRefusal(target)
  // Once WSL owns the schedule, avoid churning skips on the retained local copy.
  if (refusal?.errorCode === 'wslMoveOwnedByHost') {
    await ctx.runs.advanceNextRun(automation.id, now)
    return
  }
  if (refusal && (await ctx.runs.repeatSkip(automation.id, refusal.error, scheduledFor))) {
    await ctx.runs.advanceNextRun(automation.id, now)
    return
  }

  // At most one scheduled run waits behind one still starting; later slots fold into one skip.
  if (scheduledRunQueued(ctx.store, automation.id, scheduledFor)) {
    await recordQueuedSkip(ctx.runs, automation, scheduledFor)
    await ctx.runs.advanceNextRun(automation.id, now)
    return
  }

  // Overlap prevention (default ON), needs_owner pause, bot daily pause, and daily cost cap.
  if (!refusal && ctx.checkScheduledGuards) {
    const guardFailure =
      precheckedGuard !== undefined
        ? precheckedGuard
        : await ctx.checkScheduledGuards(automation, now, scheduledFor, 'scheduled')
    if (guardFailure) {
      if (
        guardFailure.errorCode === 'emergencyStop' ||
        guardFailure.errorCode === 'emergencyStopUnreadable'
      ) {
        // Global stop holds repeating schedules silently without writing spam skip rows; resume advances nextRunAt.
        return
      }
      await recordGuardSkip(ctx.runs, automation, scheduledFor, guardFailure)
      await ctx.runs.advanceNextRun(automation.id, now)
      return
    }
  }

  const run = await ctx.runs.createRun(
    automation,
    scheduledFor,
    'scheduled',
    undefined,
    undefined,
    earlierMissedCount > 0 ? { earlierMissedCount } : undefined
  )
  ctx.launch(automation, run, target, () => ctx.runs.advanceNextRun(automation.id, now))
}

const EARLIER_RUN_QUEUED = automationRunFailure('earlierRunQueued')

/** Another occurrence's row already waits behind a run that is still starting. */
function scheduledRunQueued(
  store: Pick<Store, 'listAutomationRuns'>,
  automationId: string,
  scheduledFor: number
): boolean {
  const runs = store.listAutomationRuns(automationId)
  return (
    runs.some((run) => run.status === 'dispatching') &&
    runs.some(
      (run) =>
        run.status === 'pending' && run.trigger === 'scheduled' && run.scheduledFor !== scheduledFor
    )
  )
}

async function recordQueuedSkip(
  runs: AutomationRunWriter,
  automation: Automation,
  scheduledFor: number
): Promise<void> {
  await recordGuardSkip(runs, automation, scheduledFor, EARLIER_RUN_QUEUED)
}

export async function recordGuardSkip(
  runs: AutomationRunWriter,
  automation: Automation,
  scheduledFor: number,
  failure: AutomationRunFailure,
  event?: AutomationRunEvent
): Promise<AutomationRun> {
  const repeated = await runs.repeatSkip(automation.id, failure.error, scheduledFor, event)
  if (repeated) {
    return repeated
  }
  const skipped = await runs.createRun(
    automation,
    scheduledFor,
    event ? 'event' : 'scheduled',
    event
  )
  if (skipped.status === 'pending') {
    return await runs.updateRun({
      runId: skipped.id,
      status: 'skipped_unavailable',
      workspaceId: automation.workspaceId,
      ...failure
    })
  }
  return skipped
}

/**
 * Asked inside the automation's lane just before an event would start a new run, never for a fold, a
 * miss or a refusal. reserve may hold the event until a time (it starts nothing and is offered again
 * then), refuse it (it starts nothing), or give the event to start with and the id the run must have;
 * created sees the run before it is launched.
 */
export type EventStartGate = {
  reserve(
    automation: Automation
  ): Promise<{ retryAt: number } | { refused: true } | { event: AutomationRunEvent; runId: string }>
  created(run: AutomationRun): void
}

export type EventRunOptions = EventStartGate | EventInTurn | EventReplayGate

type EventAdmission = {
  run: AutomationRun
  launch?: { automation: Automation; target: AutomationRunTargetResult }
}

/** Dedupe on the source's key, fold repeats on a subject, apply Grace, then run as a schedule would. */
export async function runForEvent(
  ctx: AutomationTriggerRunContext,
  automationId: string,
  event: AutomationRunEvent,
  gate?: EventRunOptions
): Promise<AutomationRun | null> {
  if (gate && 'inTurn' in gate) {
    return await recordRunInTurn(ctx, automationId, event, gate.inTurn)
  }
  const replay = gate && 'replayDeferred' in gate ? gate : undefined
  const startGate = gate && 'reserve' in gate ? gate : undefined
  // Admit one event at a time, so two on one subject cannot both miss the run to fold into.
  const admitted = await ctx.inLane(automationId, () =>
    admitEvent(ctx, automationId, event, startGate, replay)
  )
  if (!admitted?.launch) {
    return admitted?.run ?? null
  }
  return await ctx.dispatch(admitted.launch.automation, admitted.run, admitted.launch.target)
}

async function admitEvent(
  ctx: AutomationTriggerRunContext,
  automationId: string,
  event: AutomationRunEvent,
  gate: EventStartGate | undefined,
  replay: EventReplayGate | undefined
): Promise<EventAdmission | null> {
  const automation = takingAutomation(ctx.store, automationId, event)
  // A wait whose run started, on an event or its deadline, takes nothing more.
  if (!automation || (automation.once && onceClaimed(ctx.store.listAutomationRuns(automationId)))) {
    return null
  }
  const seen = eventRun(ctx.store, automationId, event, { ignoreDeferredSkips: Boolean(replay) })
  const folded = seen ?? (replay ? null : await ctx.runs.foldEvent(automationId, event))
  if (folded) {
    if (replay) {
      await replay.claimReplay()
    }
    return { run: folded }
  }
  const scheduledFor = event.occurredAt
  // Events are never wake-gated; replayed deferred events were already admitted before the pause.
  if (!replay && missedBeyondGrace({ automation, scheduledFor, now: Date.now(), wakeGateDelayMs: 0 })) {
    return { run: await recordMissedRun({ runs: ctx.runs, automation, scheduledFor, event }) }
  }
  const target = ctx.resolveTarget(automation)
  const refusal = await ctx.describeRefusal(target)
  const repeated = refusal
    ? await ctx.runs.repeatSkip(automationId, refusal.error, scheduledFor, event)
    : null
  if (repeated) {
    return { run: repeated }
  }
  if (!refusal && ctx.checkScheduledGuards) {
    // Event triggers NEVER skip for overlap; pauses, daily cost caps, and unreadable guard/ledger fail closed.
    const guardFailure = await ctx.checkScheduledGuards(automation, Date.now(), undefined, 'event')
    if (guardFailure) {
      if (replay) {
        return null
      }
      await ctx.enqueueDeferredEvent?.(automation, event, guardFailure.errorCode ?? 'guard')
      return {
        run: await recordGuardSkip(ctx.runs, automation, scheduledFor, guardFailure, event)
      }
    }
  }
  if (replay && !(await replay.claimReplay())) {
    return null
  }
  const reserved = refusal || !gate ? null : await gate.reserve(automation)
  if (reserved && !('event' in reserved)) {
    return null
  }
  const run = await ctx.runs.createRun(
    automation,
    scheduledFor,
    'event',
    reserved?.event ?? event,
    reserved?.runId
  )
  if (reserved) {
    gate?.created(run)
  }
  return { run, launch: { automation, target } }
}
