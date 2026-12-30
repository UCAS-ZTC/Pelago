// Multi-time schedule canonicalization, splitting, and combining helpers.
// Multi-rule schedules are stored in `Automation.rrule` as canonical 5-field cron rules joined by ` | `
// so older hosts (which treat `=` as RRULE and require exactly 5 cron fields) reject them cleanly
// instead of silently running a partial rule.
export {
  groupAutomationScheduleEntries,
  MULTI_SCHEDULE_COLLAPSE_THRESHOLD,
  type GroupedScheduleClause
} from './automation-schedule-groups'

export const AUTOMATION_MULTI_SCHEDULE_DELIMITER = ' | '
export const MAX_AUTOMATION_SCHEDULE_RULES = 24

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const
const CRON_DAY_ALIASES: Readonly<Record<string, number>> = {
  SUN: 0,
  MON: 1,
  TUE: 2,
  WED: 3,
  THU: 4,
  FRI: 5,
  SAT: 6
}
const NO_OP_RRULE_PARTS = new Set([
  'INTERVAL=1',
  'BYSECOND=0',
  ...DAY_CODES.map((day) => `WKST=${day}`)
])
const RRULE_PARTS_BY_FREQ: Readonly<Record<string, readonly string[]>> = {
  HOURLY: ['FREQ', 'BYMINUTE'],
  DAILY: ['FREQ', 'BYHOUR', 'BYMINUTE'],
  WEEKLY: ['FREQ', 'BYDAY', 'BYHOUR', 'BYMINUTE']
}

export function isMultiAutomationSchedule(schedule: string): boolean {
  return schedule.includes('|')
}

export function splitAutomationScheduleRules(schedule: string): string[] {
  if (!schedule.includes('|')) {
    return [schedule.trim()]
  }
  return schedule.split('|').map((part) => part.trim())
}

/** Employees write `cron:30 9 * * *` too; it can only mean the five fields behind it. */
const CRON_LABEL_RE = /^\s*cron\s*:\s*(?=\S+(?:\s+\S+){4}\s*$)/i

export function normalizeSingleScheduleCase(schedule: string): string {
  const bare = schedule.replace(CRON_LABEL_RE, '')
  return bare.includes('=') ? bare.replace(/[a-z]+/g, (text) => text.toUpperCase()) : bare
}

function formatDayOfWeekCronField(days: readonly number[]): string {
  const unique = [...new Set(days)].sort((a, b) => a - b)
  if (unique.length === 7) {
    return '*'
  }
  if (unique.length === 5 && unique.join(',') === '1,2,3,4,5') {
    return '1-5'
  }
  return unique.join(',')
}

/** Converts a clean supported RRULE into its equivalent canonical 5-field cron; returns null if unsupported/invalid. */
export function rruleToCanonicalCron(raw: string): string | null {
  const upper = normalizeSingleScheduleCase(raw.trim())
  if (!upper.includes('=')) {
    return null
  }
  const entries = new Map<string, string>()
  for (const part of upper.split(';')) {
    if (!part) {
      continue
    }
    const [key, value, extra] = part.split('=')
    if (!key || !value || extra !== undefined || entries.has(key)) {
      return null
    }
    entries.set(key, value)
  }
  const freq = entries.get('FREQ')
  if (freq !== 'HOURLY' && freq !== 'DAILY' && freq !== 'WEEKLY') {
    return null
  }
  const supported = RRULE_PARTS_BY_FREQ[freq]!
  for (const [key, value] of entries) {
    if (!supported.includes(key) && !NO_OP_RRULE_PARTS.has(`${key}=${value}`)) {
      return null
    }
  }
  const byHour = Number(entries.get('BYHOUR') ?? '9')
  const byMinute = Number(entries.get('BYMINUTE') ?? '0')
  if (
    !Number.isInteger(byHour) ||
    byHour < 0 ||
    byHour > 23 ||
    !Number.isInteger(byMinute) ||
    byMinute < 0 ||
    byMinute > 59
  ) {
    return null
  }
  if (freq === 'HOURLY') {
    return `${byMinute} * * * *`
  }
  if (freq === 'DAILY') {
    return `${byMinute} ${byHour} * * *`
  }
  const rawDays = (entries.get('BYDAY') ?? '').split(',').filter(Boolean)
  if (rawDays.length === 0) {
    return null
  }
  const dayNums: number[] = []
  for (const code of rawDays) {
    const idx = DAY_CODES.indexOf(code as (typeof DAY_CODES)[number])
    if (idx === -1) {
      return null
    }
    dayNums.push(idx)
  }
  return `${byMinute} ${byHour} * * ${formatDayOfWeekCronField(dayNums)}`
}

function normalizeSimpleIntField(field: string, min: number, max: number): string {
  if (/^\d+$/.test(field)) {
    const num = Number(field)
    if (Number.isInteger(num) && num >= min && num <= max) {
      return String(num)
    }
  }
  return field
}

function normalizeDowField(field: string): string {
  const upper = field.toUpperCase()
  if (upper === '*') {
    return '*'
  }
  if (/^\d+$/.test(upper)) {
    const num = Number(upper)
    if (num >= 0 && num <= 7) {
      return String(num === 7 ? 0 : num)
    }
    return field
  }
  if (Object.hasOwn(CRON_DAY_ALIASES, upper)) {
    return String(CRON_DAY_ALIASES[upper]!)
  }
  if (upper === 'MON-FRI' || upper === '1,2,3,4,5' || upper === '1-5') {
    return '1-5'
  }
  if (/^(?:\d+(?:,\d+)+)$/.test(upper)) {
    const nums = upper.split(',').map((part) => {
      const n = Number(part)
      return n === 7 ? 0 : n
    })
    if (nums.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)) {
      return formatDayOfWeekCronField(nums)
    }
  }
  return field
}

/** Normalizes a single rule (RRULE or 5-field cron) to canonical 5-field cron for multi-rule storage. */
export function normalizeRuleToCanonicalCron(raw: string): string | null {
  const trimmed = raw.replace(CRON_LABEL_RE, '').trim()
  if (!trimmed) {
    return null
  }
  if (trimmed.includes('=')) {
    return rruleToCanonicalCron(trimmed)
  }
  const fields = trimmed.split(/\s+/)
  if (fields.length !== 5) {
    return null
  }
  const [min, hour, dom, month, dow] = fields as [string, string, string, string, string]
  return [
    normalizeSimpleIntField(min, 0, 59),
    normalizeSimpleIntField(hour, 0, 23),
    normalizeSimpleIntField(dom, 1, 31),
    normalizeSimpleIntField(month, 1, 12),
    normalizeDowField(dow)
  ].join(' ')
}

function canonicalCronSortKey(cron: string): [number, number, number, number, string] {
  const fields = cron.split(' ')
  if (fields.length !== 5) {
    return [9, 99, 99, 99, cron]
  }
  const [min, hour, dom, month, dow] = fields as [string, string, string, string, string]
  const m = /^\d+$/.test(min) ? Number(min) : 99
  const h = /^\d+$/.test(hour) ? Number(hour) : 99
  if (dom === '*' && month === '*') {
    if (dow === '*' && h < 99 && m < 99) {
      return [0, h, m, 0, cron]
    }
    if (dow === '1-5' && h < 99 && m < 99) {
      return [1, h, m, 0, cron]
    }
    if (/^[0-6]$/.test(dow) && h < 99 && m < 99) {
      return [2, Number(dow), h, m, cron]
    }
    if (hour === '*' && dow === '*' && m < 99) {
      return [3, 0, m, 0, cron]
    }
  }
  return [4, h, m, 99, cron]
}

function compareCanonicalCrons(left: string, right: string): number {
  const a = canonicalCronSortKey(left)
  const b = canonicalCronSortKey(right)
  for (let i = 0; i < 4; i += 1) {
    if (a[i]! !== b[i]!) {
      return (a[i] as number) - (b[i] as number)
    }
  }
  return a[4].localeCompare(b[4])
}

/**
 * Canonicalizes a multi-rule schedule (`|`-separated) into a unique, sorted, deduplicated
 * ` | `-joined list of 5-field crons with zero `=` characters. If any segment is empty or
 * unparseable (or > 24 rules), preserves trimmed segments so downstream validation refuses them.
 */
export function canonicalMultiAutomationSchedule(schedule: string): string {
  const rawParts = splitAutomationScheduleRules(schedule)
  if (rawParts.length <= 1) {
    return normalizeSingleScheduleCase(schedule)
  }
  if (rawParts.length > MAX_AUTOMATION_SCHEDULE_RULES || rawParts.some((part) => part.length === 0)) {
    return rawParts.join(AUTOMATION_MULTI_SCHEDULE_DELIMITER)
  }
  const normalized: string[] = []
  for (const part of rawParts) {
    const cron = normalizeRuleToCanonicalCron(part)
    if (cron === null) {
      return rawParts.join(AUTOMATION_MULTI_SCHEDULE_DELIMITER)
    }
    normalized.push(cron)
  }
  const uniqueSorted = [...new Set(normalized)].sort(compareCanonicalCrons)
  return uniqueSorted.join(AUTOMATION_MULTI_SCHEDULE_DELIMITER)
}

/**
 * Combines 1..24 schedule rules into one canonical `Automation.rrule` string.
 * A single rule preserves its exact legacy form; 2..24 rules canonicalize to ` | `-joined crons.
 */
export function combineAutomationSchedules(rules: readonly string[]): string {
  const flattened = rules.flatMap((rule) => splitAutomationScheduleRules(rule))
  if (flattened.length === 0 || flattened.some((part) => part.length === 0)) {
    throw new Error('Schedule must contain at least one valid time.')
  }
  if (flattened.length === 1) {
    return normalizeSingleScheduleCase(flattened[0]!)
  }
  const canonicals: string[] = []
  for (const part of flattened) {
    const cron = normalizeRuleToCanonicalCron(part)
    if (cron === null) {
      throw new Error(`Invalid schedule entry: ${part}`)
    }
    canonicals.push(cron)
  }
  const uniqueSorted = [...new Set(canonicals)].sort(compareCanonicalCrons)
  if (uniqueSorted.length > MAX_AUTOMATION_SCHEDULE_RULES) {
    throw new Error(
      `An automation can have at most ${MAX_AUTOMATION_SCHEDULE_RULES} scheduled times.`
    )
  }
  if (uniqueSorted.length === 1) {
    // Preserve legacy single-rule form if all inputs were identical to the first rule.
    return normalizeSingleScheduleCase(flattened[0]!)
  }
  return uniqueSorted.join(AUTOMATION_MULTI_SCHEDULE_DELIMITER)
}
