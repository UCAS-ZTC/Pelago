// Pure event-automation lookup and in-turn recording helpers extracted from automation-trigger-runs.ts.
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { runHasEvent, type AutomationRunEvent } from '../../shared/automation-event-triggers'
import type { Store } from '../persistence/loading-store/store'
import { isDeferredEventSkipRun } from './automation-deferred-events'
import type { AutomationRunWriter } from './run-history/run-writer'

/** The event was a message the bot answered: its turn, in this chat, ran it instead of a run of its own. */
export type EventInTurn = { inTurn: { worktreeId: string; sessionId: string } | null }

/** The automation, while it takes the event; one from before it existed (a source's late resend) starts nothing. */
export function takingAutomation(
  store: Pick<Store, 'listAutomations'>,
  automationId: string,
  event: AutomationRunEvent
): Automation | null {
  const automation = store.listAutomations().find((entry) => entry.id === automationId)
  return automation?.enabled &&
    event.occurredAt >= automation.createdAt &&
    automation.on?.some((trigger) => trigger.id === event.triggerId)
    ? automation
    : null
}

/** The run the source event already reached, if any. */
export function eventRun(
  store: Pick<Store, 'listAutomationRuns'>,
  automationId: string,
  event: Pick<AutomationRunEvent, 'key'>,
  options?: { ignoreDeferredSkips?: boolean }
): AutomationRun | undefined {
  return store.listAutomationRuns(automationId).find((run) => {
    if (run.trigger !== 'event' || !runHasEvent(run, event.key)) {
      return false
    }
    if (options?.ignoreDeferredSkips && isDeferredEventSkipRun(run)) {
      return false
    }
    return true
  })
}

/**
 * An event a bot's conversation turn ran instead of a run of its own: recorded in the automation's
 * history as handled there, so a resend of it starts nothing. Null once the automation no longer
 * takes it, or another run already has it.
 */
export async function recordRunInTurn(
  ctx: {
    store: Pick<Store, 'listAutomations' | 'listAutomationRuns'>
    runs: AutomationRunWriter
    inLane<T>(automationId: string, operation: () => Promise<T>): Promise<T>
  },
  automationId: string,
  event: AutomationRunEvent,
  chat: EventInTurn['inTurn']
): Promise<AutomationRun | null> {
  return await ctx.inLane(automationId, async () => {
    const automation = takingAutomation(ctx.store, automationId, event)
    if (!automation || eventRun(ctx.store, automationId, event)) {
      return null
    }
    const run = await ctx.runs.createRun(automation, event.occurredAt, 'event', event)
    return await ctx.runs.updateRun({
      runId: run.id,
      status: 'completed',
      handledInTurn: true,
      ...(chat
        ? { sessionKind: 'chat', chatSessionId: chat.sessionId, workspaceId: chat.worktreeId }
        : {})
    })
  })
}

/** Run now on an event automation replays its latest event, so it does what the next event would. */
export function latestAutomationEvent(
  store: Pick<Store, 'listAutomationRuns'>,
  automation: Automation
): AutomationRunEvent | undefined {
  if (!automation.on) {
    return undefined
  }
  // A run's event is the latest one folded into it, so pick by when events happened.
  return store
    .listAutomationRuns(automation.id)
    .map((run) => run.event)
    .reduce<AutomationRunEvent | undefined>(
      (latest, event) =>
        event && (!latest || event.occurredAt > latest.occurredAt) ? event : latest,
      undefined
    )
}
