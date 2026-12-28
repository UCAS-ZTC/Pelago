// What one line of the event history says: names instead of ids, and the result text instead of its JSON.
import { ellipsizeCodeUnits } from '../../../../shared/text/surrogate-safe-text-slice'

const PREVIEW_MAX_CHARS = 200
const ID_LIKE = /^(?:[a-z]+[-_:])?[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}$/i
const NAME_FIELDS = [
  ['automation:', 'automationName'],
  ['pipeline:', 'pipelineName']
] as const
const TEXT_FIELDS = ['error', 'outputPreview', 'message', 'summary'] as const

export type EventEmployeeNames = ReadonlyMap<string, { name: string }>

/** An employee, scheduled task or pipeline is shown by its name; everything else as recorded. */
export function eventSourceName(
  event: { source: string; payload?: unknown },
  employees: EventEmployeeNames
): string {
  const { source, payload } = event
  if (source.startsWith('bot:')) {
    return employees.get(source.slice(4))?.name ?? source
  }
  const field = NAME_FIELDS.find(([prefix]) => source.startsWith(prefix))?.[1]
  const name: unknown =
    field && typeof payload === 'object' && payload !== null
      ? Reflect.get(payload, field)
      : undefined
  return typeof name === 'string' && name.trim() ? name : source
}

/** An id means nothing to a reader; it stays in the event details. */
export function readableEventSubject(subject: string | undefined): string | null {
  return subject && !ID_LIKE.test(subject) ? subject : null
}

export function eventResultPreview(result: unknown): string {
  if (result === undefined || result === null) {
    return ''
  }
  if (typeof result === 'object') {
    for (const field of TEXT_FIELDS) {
      const text: unknown = Reflect.get(result, field)
      if (typeof text === 'string' && text.trim()) {
        return ellipsizeCodeUnits(text.trim(), PREVIEW_MAX_CHARS)
      }
    }
  }
  try {
    const raw = JSON.stringify(result)
    return !raw || raw === '{}' ? '' : ellipsizeCodeUnits(raw, PREVIEW_MAX_CHARS)
  } catch {
    return ''
  }
}
