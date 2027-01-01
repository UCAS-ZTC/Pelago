// What one event or reminder kept while automatic runs were stopped is about, read from its own record.
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  EMERGENCY_STOP_ONCE_REASON,
  EMERGENCY_STOP_ZTC_EVENT_REASON,
  type EmergencyStopHeldItemSummary,
  type HeldEventFacts
} from '../../../shared/automations/automation-emergency-stop'
import type { AutomationRunEvent } from '../../../shared/automation-event-triggers'
import { eventTextAt } from '../../../shared/ztc-events/ztc-event-result-words'
import type { ZtcEventEnvelope } from '../../../shared/ztc-events/ztc-event-types'
import type { PelagoDeferredAutomationEventRecord } from '../../bots/pelago-org/pelago-automation-deferred-events-queries'

const MAX_FACT = 200

/** The first text that is known for each fact; a fact nobody knows is left out. */
function factsOf(known: Partial<Record<keyof HeldEventFacts, readonly unknown[]>>): HeldEventFacts {
  return Object.fromEntries(
    Object.entries(known).flatMap(([fact, texts]) => {
      const text = texts.find((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
      return text ? [[fact, text.trim().slice(0, MAX_FACT)]] : []
    })
  )
}

const ruleEventFacts = ({ type, payload, result }: Partial<ZtcEventEnvelope>): HeldEventFacts =>
  factsOf({
    type: [type],
    who: [eventTextAt(payload, 'actor', 'name')],
    what: ['title', 'automationName', 'pipelineName'].map((key) => eventTextAt(payload, key)),
    error: [eventTextAt(result, 'error'), eventTextAt(result, 'reason')]
  })

export function parseDeferredRowSummary(
  row: PelagoDeferredAutomationEventRecord,
  automationById: ReadonlyMap<string, Automation>
): EmergencyStopHeldItemSummary {
  if (row.reason === EMERGENCY_STOP_ZTC_EVENT_REASON) {
    let title = 'Event rule'
    let occurredAt = row.enqueuedAt
    let about: HeldEventFacts | undefined
    try {
      const { ruleName, envelope } = JSON.parse(row.eventJson) as {
        ruleName?: string
        envelope?: Partial<ZtcEventEnvelope>
      }
      title = ruleName || envelope?.type || title
      occurredAt = typeof envelope?.occurredAt === 'number' ? envelope.occurredAt : occurredAt
      about = envelope ? ruleEventFacts(envelope) : undefined
    } catch {
      // Fallback title.
    }
    return { id: `deferred:${row.id}`, kind: 'ztc_event', title, occurredAt, ...(about ? { about } : {}) }
  }
  if (row.reason === EMERGENCY_STOP_ONCE_REASON) {
    const auto = automationById.get(row.automationId)
    let title = auto?.name ?? row.automationId
    let occurredAt = row.enqueuedAt
    try {
      const parsed = JSON.parse(row.eventJson) as { automationName?: string; dueAt?: number }
      occurredAt = typeof parsed.dueAt === 'number' ? parsed.dueAt : occurredAt
      if (!auto && parsed.automationName) {
        title = parsed.automationName
      }
    } catch {
      // Fallback title.
    }
    return { id: `deferred:${row.id}`, kind: 'once', title, occurredAt }
  }
  const title = automationById.get(row.automationId)?.name ?? row.automationId
  let occurredAt = row.enqueuedAt
  let about: HeldEventFacts = {}
  try {
    const event = JSON.parse(row.eventJson) as Partial<AutomationRunEvent>
    occurredAt = typeof event.occurredAt === 'number' ? event.occurredAt : occurredAt
    about = factsOf({ who: [event.actor], what: [event.text, event.subject] })
  } catch {
    // The task's name says at least who will work on it.
  }
  return { id: `deferred:${row.id}`, kind: 'event', title, occurredAt, about }
}
