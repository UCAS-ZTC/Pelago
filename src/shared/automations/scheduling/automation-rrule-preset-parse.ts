// RRULE-specific parsing and preset mapping helpers (extracted to keep schedule parsing modular).
import type { AutomationSchedulePreset } from '../automation-definition'
import { normalizeSingleScheduleCase } from './automation-schedule-multi'

export type ParsedRrule = {
  kind: 'rrule'
  freq: 'HOURLY' | 'DAILY' | 'WEEKLY'
  byDay: string[]
  byHour: number
  byMinute: number
  /** First part the scheduler drops; stored rules still run without it. */
  ignoredPart: string | null
}

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const
const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR'] as const
const RRULE_PARTS_BY_FREQ = {
  HOURLY: ['FREQ', 'BYMINUTE'],
  DAILY: ['FREQ', 'BYHOUR', 'BYMINUTE'],
  WEEKLY: ['FREQ', 'BYDAY', 'BYHOUR', 'BYMINUTE']
} as const
// Parts that match what the scheduler already does, so dropping them changes nothing.
const NO_OP_RRULE_PARTS = new Set([
  'INTERVAL=1',
  'BYSECOND=0',
  ...DAY_CODES.map((day) => `WKST=${day}`)
])

export function parseRrule(rrule: string): ParsedRrule {
  const entries = new Map<string, string>()
  let ignoredPart: string | null = null
  for (const part of normalizeSingleScheduleCase(rrule).split(';')) {
    if (!part) {
      continue
    }
    const [key, value, extra] = part.split('=')
    const upperKey = key?.toUpperCase()
    if (!upperKey || !value || extra !== undefined) {
      ignoredPart ??= part
    }
    if (upperKey && value) {
      // A repeated key overwrites the earlier one, so the earlier part is the one dropped.
      const earlier = entries.get(upperKey)
      if (earlier !== undefined) {
        ignoredPart ??= `${upperKey}=${earlier}`
      }
      entries.set(upperKey, value)
    }
  }
  const freq = entries.get('FREQ')
  if (freq !== 'HOURLY' && freq !== 'DAILY' && freq !== 'WEEKLY') {
    throw new Error('Unsupported automation recurrence.')
  }
  if (ignoredPart === null) {
    const supported: readonly string[] = RRULE_PARTS_BY_FREQ[freq]
    for (const [key, value] of entries) {
      if (!supported.includes(key) && !NO_OP_RRULE_PARTS.has(`${key}=${value}`)) {
        ignoredPart = `${key}=${value}`
        break
      }
    }
  }
  const byHour = Number(entries.get('BYHOUR') ?? '9')
  const byMinute = Number(entries.get('BYMINUTE') ?? '0')
  if (!Number.isInteger(byHour) || byHour < 0 || byHour > 23) {
    throw new Error('Invalid recurrence hour.')
  }
  if (!Number.isInteger(byMinute) || byMinute < 0 || byMinute > 59) {
    throw new Error('Invalid recurrence minute.')
  }
  const byDay = (entries.get('BYDAY') ?? '').split(',').filter(Boolean)
  if (
    freq === 'WEEKLY' &&
    (byDay.length === 0 ||
      byDay.some((day) => !DAY_CODES.includes(day as (typeof DAY_CODES)[number])))
  ) {
    throw new Error('Invalid recurrence day.')
  }
  return { kind: 'rrule', freq, byDay, byHour, byMinute, ignoredPart }
}

export function parseAutomationRrule(rrule: string): {
  preset: AutomationSchedulePreset
  hour: number
  minute: number
  dayOfWeek: number
} {
  const rule = parseRrule(rrule)
  if (rule.freq === 'HOURLY') {
    return { preset: 'hourly', hour: rule.byHour, minute: rule.byMinute, dayOfWeek: 1 }
  }
  if (rule.freq === 'DAILY') {
    return { preset: 'daily', hour: rule.byHour, minute: rule.byMinute, dayOfWeek: 1 }
  }
  if (rule.byDay.join(',') === WEEKDAY_CODES.join(',')) {
    return { preset: 'weekdays', hour: rule.byHour, minute: rule.byMinute, dayOfWeek: 1 }
  }
  if (rule.byDay.length !== 1) {
    throw new Error('Invalid recurrence day.')
  }
  const dayCode = rule.byDay[0]
  const dayOfWeek = DAY_CODES.indexOf(dayCode as (typeof DAY_CODES)[number])
  if (dayOfWeek === -1) {
    throw new Error('Invalid recurrence day.')
  }
  return {
    preset: 'weekly',
    hour: rule.byHour,
    minute: rule.byMinute,
    dayOfWeek
  }
}

export function tryParseAutomationRrule(
  rrule: string
): ReturnType<typeof parseAutomationRrule> | null {
  try {
    return parseAutomationRrule(rrule)
  } catch {
    return null
  }
}
