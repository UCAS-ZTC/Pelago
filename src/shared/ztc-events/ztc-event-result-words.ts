// What an event's data says in words. Kept apart from the message writers: phones read messages back with it.
import { pelagoSystemNoteText } from '../ztc-bots/pelago-system-note'
import type { ZtcEventEnvelope } from './ztc-event-types'

export type EventWordsLocale = 'en' | 'zh' | 'zh-Hant'
export type EventFacts = Pick<ZtcEventEnvelope, 'payload' | 'result'>

/** "circuit_broken": a reason written for a program. */
const REASON_CODE_RE = /^[a-z]+(?:_[a-z]+)*$/

export function eventTextAt(value: unknown, ...path: string[]): string {
  let current: unknown = value
  for (const key of path) {
    current =
      typeof current === 'object' && current !== null
        ? Object.getOwnPropertyDescriptor(current, key)?.value
        : undefined
  }
  return typeof current === 'string' ? current.trim() : ''
}

/** What went wrong; empty when the event does not say. */
export function eventReasonText({ payload, result }: EventFacts, locale: EventWordsLocale): string {
  const reason = eventTextAt(result, 'reason') || eventTextAt(payload, 'reason')
  const text = eventTextAt(result, 'error') || (REASON_CODE_RE.test(reason) ? '' : reason)
  return pelagoSystemNoteText(text, locale)
}

/** What went wrong or what was said; empty when the event has no words. */
export function eventOutcomeText(event: EventFacts, locale: EventWordsLocale): string {
  return (
    eventReasonText(event, locale) ||
    eventTextAt(event.result, 'summary') ||
    eventTextAt(event.result, 'outputPreview')
  )
}
