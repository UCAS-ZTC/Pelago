// What went wrong in a briefing's period, by name: the same failure of the same thing is one row with a count.
import type { ZtcEventEnvelope, ZtcEventRule } from '../ztc-events/ztc-event-types'
import { eventTextAt } from '../ztc-events/ztc-event-result-words'
import type { PelagoDelegationRecord } from './pelago-delegation-contract'
import type { PelagoDigestLabels } from './pelago-operating-digest-words'

export type PelagoDigestEvent = Pick<ZtcEventEnvelope, 'eventId' | 'type' | 'occurredAt' | 'result'> &
  Partial<Pick<ZtcEventEnvelope, 'actorBotId' | 'payload'>>
export type PelagoDigestRule = Pick<ZtcEventRule, 'enabled' | 'circuitBroken'> &
  Partial<Pick<ZtcEventRule, 'id' | 'name' | 'trippedAt'>>

export type PelagoDigestProblem = {
  id: string
  what: string
  /** The employee, task or workflow by name; null when no name is known. */
  about: string | null
  at: number | null
  times: number
  tone: 'error' | 'warn'
}

const FAILURE_EVENT_TYPES = new Set<string>([
  'delegation.escalated',
  'delegation.stalled',
  'delegation.rejected'
])

/** The run stopped on purpose: it waits for a yes, or the owner paused it. */
const PLANNED_PAUSES = new Set(['human_approval', 'owner_paused'])

export function isDigestFailure(event: Pick<ZtcEventEnvelope, 'type' | 'result'>): boolean {
  if (
    event.type === 'pipeline.run.paused' &&
    PLANNED_PAUSES.has(eventTextAt(event.result, 'pausedReason'))
  ) {
    return false
  }
  if (event.type.endsWith('.failed') || FAILURE_EVENT_TYPES.has(event.type)) {
    return true
  }
  return event.result.ok === false || eventTextAt(event.result, 'error') !== ''
}

/** A failed reply inside a task, or a check inside a workflow: the task or workflow reports it by name. */
function reportedByAnotherEvent({ type, payload }: PelagoDigestEvent): boolean {
  return (
    type === 'pipeline.gate.failed' ||
    payload?.delegationHandled === true ||
    payload?.automationHandled === true
  )
}

function nameOf(
  { type, payload, actorBotId }: PelagoDigestEvent,
  employees: ReadonlyMap<string, string>,
  tasks: ReadonlyMap<string, string>
): string {
  if (type.startsWith('delegation.')) {
    return eventTextAt(payload, 'title') || tasks.get(eventTextAt(payload, 'delegationId')) || ''
  }
  if (type.startsWith('pipeline.')) {
    return eventTextAt(payload, 'pipelineName')
  }
  if (type.startsWith('local.pr.')) {
    return eventTextAt(payload, 'prKey')
  }
  const automation = eventTextAt(payload, 'automationName')
  // A deleted scheduled task is recorded with its id for a name.
  if (automation && automation !== eventTextAt(payload, 'automationId')) {
    return automation
  }
  return employees.get(eventTextAt(payload, 'botId') || (actorBotId ?? '')) ?? ''
}

export function collectDigestProblems(input: {
  /** Of the briefing's period only. */
  events: readonly PelagoDigestEvent[]
  rules: readonly PelagoDigestRule[]
  bots: readonly { id: string; name: string }[]
  delegations: readonly (Pick<PelagoDelegationRecord, 'delegationId'> &
    Partial<Pick<PelagoDelegationRecord, 'title'>>)[]
  labels: Pick<PelagoDigestLabels, 'failures' | 'otherFailure' | 'ruleStopped'>
}): PelagoDigestProblem[] {
  const { labels } = input
  const employees = new Map(input.bots.map((bot) => [bot.id, bot.name.trim()]))
  const tasks = new Map(input.delegations.map((task) => [task.delegationId, task.title?.trim() ?? '']))
  // A stopped rule stays stopped until somebody turns it on again, so it is listed first and in every period.
  const stoppedRules = input.rules
    .filter((rule) => rule.circuitBroken)
    .map((rule, index): PelagoDigestProblem => ({
      id: rule.id ?? `rule-${index + 1}`,
      what: labels.ruleStopped,
      about: rule.name?.trim() || null,
      at: rule.trippedAt ?? null,
      times: 1,
      tone: 'error'
    }))
  const failures = new Map<string, PelagoDigestProblem>()
  const newestFirst = input.events
    .filter((event) => isDigestFailure(event) && !reportedByAnotherEvent(event))
    .toSorted((a, b) => b.occurredAt - a.occurredAt || (a.eventId < b.eventId ? -1 : 1))
  for (const event of newestFirst) {
    const what = Object.hasOwn(labels.failures, event.type)
      ? labels.failures[event.type]!
      : labels.otherFailure
    const about = nameOf(event, employees, tasks) || null
    const key = `${what}\0${about ?? ''}`
    const known = failures.get(key)
    if (known) {
      known.times += 1
      continue
    }
    failures.set(key, {
      id: event.eventId,
      what,
      about,
      at: event.occurredAt,
      times: 1,
      tone: event.type.endsWith('.failed') ? 'error' : 'warn'
    })
  }
  return [...stoppedRules, ...failures.values()]
}
