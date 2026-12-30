import {
  parseCronExpression,
  parseSchedule,
  tryParseAutomationRrule,
  type ParsedCron,
  type ParsedSingleSchedule
} from './automation-schedule-parsing'
import {
  groupAutomationScheduleEntries,
  MULTI_SCHEDULE_COLLAPSE_THRESHOLD,
  splitAutomationScheduleRules
} from './automation-schedule-multi'
import { cronHasPossibleOccurrence } from './automation-cron-occurrence'
import { escapeTerminalControlCharacters } from '../../terminal/output/terminal-control-character-escape'

export {
  MAX_UNAPPROVED_RUNS_PER_HOUR,
  exceedsMaxRunsPerHour,
  exceedsMaxRunsPerHourFromInputs
} from './automation-schedule-frequency'

export type AutomationCronScheduleClassification =
  | { kind: 'hourly'; minute: number; label: string }
  | { kind: 'daily'; hour: number; minute: number; label: string }
  | { kind: 'weekdays'; hour: number; minute: number; label: string }
  | { kind: 'weekly'; hour: number; minute: number; dayOfWeek: number; label: string }
  | { kind: 'custom'; label: string }
  | { kind: 'invalid'; label: string }

/** Locale-free single schedule shape: the renderer localizes it, the CLI renders it in English. */
export type SingleAutomationScheduleDescriptor =
  | { kind: 'hourly'; minute: number }
  | { kind: 'daily'; hour: number; minute: number }
  | { kind: 'weekdays'; hour: number; minute: number }
  | { kind: 'weekly'; hour: number; minute: number; dayOfWeek: number }
  // `expression` carries a scheduler-valid RRULE/cron no preset sentence can name (#24985).
  | { kind: 'custom'; expression?: string }
  | { kind: 'invalid' }

/** Locale-free schedule shape: either one rule or a multi-time list of rules. */
export type AutomationScheduleDescriptor =
  | SingleAutomationScheduleDescriptor
  | { kind: 'multi'; entries: readonly SingleAutomationScheduleDescriptor[] }

// Why: shared labels feed the CLI, which must stay English regardless of OS or UI locale.
const EN_DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday'
] as const

/** Clock-time portion of a schedule label; numeric shape follows the OS region by convention. */
export function formatAutomationScheduleTime(hour: number, minute: number): string {
  return formatTime(hour, minute)
}

let timeFormat: Intl.DateTimeFormat | null = null

// Why: a UTC instant has no DST gap, so a time skipped today (2:30 on spring-forward day) keeps its saved label.
function formatTime(hour: number, minute: number): string {
  timeFormat ??= new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC'
  })
  return timeFormat.format(Date.UTC(2000, 0, 1, hour, minute))
}

function getSingleSetValue(values: Set<number>): number | null {
  if (values.size !== 1) {
    return null
  }
  return values.values().next().value as number
}

function setContainsExactly(values: Set<number>, expected: readonly number[]): boolean {
  if (values.size !== expected.length) {
    return false
  }
  return expected.every((value) => values.has(value))
}

function setContainsRange(values: Set<number>, min: number, max: number): boolean {
  if (values.size !== max - min + 1) {
    return false
  }
  for (let value = min; value <= max; value += 1) {
    if (!values.has(value)) {
      return false
    }
  }
  return true
}

function classifyParsedCronSchedule(rule: ParsedCron): AutomationCronScheduleClassification {
  if (!cronHasPossibleOccurrence(rule, Date.now())) {
    return { kind: 'invalid', label: 'Invalid schedule' }
  }
  const minute = getSingleSetValue(rule.minutes)
  const hour = getSingleSetValue(rule.hours)
  const unrestrictedMonth = setContainsRange(rule.months, 1, 12)
  const everyDayOfMonth = setContainsRange(rule.daysOfMonth, 1, 31)
  const everyDayOfWeek = setContainsRange(rule.daysOfWeek, 0, 6)
  // Describe matched days, not lexical flags selecting AND/OR.
  const matchesEitherDayField = rule.dayOfMonthRestricted && rule.dayOfWeekRestricted
  const everyDay = matchesEitherDayField
    ? everyDayOfMonth || everyDayOfWeek
    : everyDayOfMonth && everyDayOfWeek
  const unrestrictedCalendar = everyDayOfMonth && unrestrictedMonth
  if (minute !== null && setContainsRange(rule.hours, 0, 23) && unrestrictedMonth && everyDay) {
    return {
      kind: 'hourly',
      minute,
      label: `Hourly at :${String(minute).padStart(2, '0')}`
    }
  }
  if (minute !== null && hour !== null && unrestrictedMonth && everyDay) {
    return { kind: 'daily', hour, minute, label: `Daily at ${formatTime(hour, minute)}` }
  }
  // Weekday/weekly names only read true under AND; under OR the day-of-month half fires too.
  if (minute !== null && hour !== null && unrestrictedCalendar && !matchesEitherDayField) {
    const time = formatTime(hour, minute)
    if (setContainsExactly(rule.daysOfWeek, [1, 2, 3, 4, 5])) {
      return { kind: 'weekdays', hour, minute, label: `Weekdays at ${time}` }
    }
    const dayOfWeek = getSingleSetValue(rule.daysOfWeek)
    if (dayOfWeek !== null) {
      return {
        kind: 'weekly',
        hour,
        minute,
        dayOfWeek,
        label: `${EN_DAY_NAMES[dayOfWeek]}s at ${time}`
      }
    }
  }
  return { kind: 'custom', label: 'Custom schedule' }
}

export function classifyAutomationCronSchedule(
  schedule: string
): AutomationCronScheduleClassification {
  try {
    return classifyParsedCronSchedule(parseCronExpression(schedule.trim()))
  } catch {
    return { kind: 'invalid', label: 'Invalid schedule' }
  }
}

function formatEnglishMultiSchedule(
  entries: readonly SingleAutomationScheduleDescriptor[]
): string {
  const clauses = groupAutomationScheduleEntries(entries)
  if (entries.length > MULTI_SCHEDULE_COLLAPSE_THRESHOLD) {
    if (clauses.length === 1) {
      const only = clauses[0]!
      if (only.kind === 'daily') {
        return `Daily, ${entries.length} times`
      }
      if (only.kind === 'weekdays') {
        return `Weekdays, ${entries.length} times`
      }
      if (only.kind === 'weekly') {
        return `${EN_DAY_NAMES[only.dayOfWeek]}s, ${entries.length} times`
      }
    }
    return `${entries.length} scheduled times`
  }
  return clauses
    .map((clause) => {
      if (clause.kind === 'daily') {
        return `Daily at ${clause.times.map((t) => formatTime(t.hour, t.minute)).join(', ')}`
      }
      if (clause.kind === 'weekdays') {
        return `Weekdays at ${clause.times.map((t) => formatTime(t.hour, t.minute)).join(', ')}`
      }
      if (clause.kind === 'weekly') {
        return `${EN_DAY_NAMES[clause.dayOfWeek]}s at ${clause.times.map((t) => formatTime(t.hour, t.minute)).join(', ')}`
      }
      if (clause.kind === 'hourly') {
        return `Hourly at ${clause.minutes.map((m) => `:${String(m).padStart(2, '0')}`).join(', ')}`
      }
      if (clause.kind === 'custom') {
        return clause.expression ?? 'Custom schedule'
      }
      return 'Invalid schedule'
    })
    .join('; ')
}

export function formatAutomationSchedule(scheduleExpression: string): string {
  const descriptor = describeAutomationSchedule(scheduleExpression)
  if (descriptor.kind === 'multi') {
    return formatEnglishMultiSchedule(descriptor.entries)
  }
  if (descriptor.kind === 'invalid') {
    return 'Invalid schedule'
  }
  if (descriptor.kind === 'custom') {
    return descriptor.expression ?? 'Custom schedule'
  }
  if (descriptor.kind === 'hourly') {
    return `Hourly at :${String(descriptor.minute).padStart(2, '0')}`
  }
  const time = formatTime(descriptor.hour, descriptor.minute)
  if (descriptor.kind === 'daily') {
    return `Daily at ${time}`
  }
  if (descriptor.kind === 'weekdays') {
    return `Weekdays at ${time}`
  }
  return `${EN_DAY_NAMES[descriptor.dayOfWeek]}s at ${time}`
}

function toScheduleDescriptor(
  classification: AutomationCronScheduleClassification
): SingleAutomationScheduleDescriptor {
  const { label: _label, ...descriptor } = classification
  return descriptor
}

function describeSingleSchedule(
  trimmed: string,
  schedule: ParsedSingleSchedule
): SingleAutomationScheduleDescriptor {
  if (schedule.kind === 'cron') {
    return toScheduleDescriptor(classifyParsedCronSchedule(schedule))
  }
  const rrule = tryParseAutomationRrule(trimmed)
  if (rrule === null) {
    return { kind: 'custom', expression: escapeTerminalControlCharacters(trimmed, true) }
  }
  if (rrule.preset === 'hourly') {
    return { kind: 'hourly', minute: rrule.minute }
  }
  if (rrule.preset === 'weekly') {
    return {
      kind: 'weekly',
      hour: rrule.hour,
      minute: rrule.minute,
      dayOfWeek: rrule.dayOfWeek
    }
  }
  if (rrule.preset === 'weekdays') {
    return { kind: 'weekdays', hour: rrule.hour, minute: rrule.minute }
  }
  return { kind: 'daily', hour: rrule.hour, minute: rrule.minute }
}

/** Share cron/RRULE parsing with formatAutomationSchedule, returning locale-free shape for caller-owned copy. */
export function describeAutomationSchedule(
  scheduleExpression: string
): AutomationScheduleDescriptor {
  try {
    const trimmed = scheduleExpression.trim()
    const schedule = parseSchedule(trimmed)
    if (schedule.kind === 'multi') {
      const parts = splitAutomationScheduleRules(trimmed)
      const entries = schedule.rules.map((rule, index) =>
        describeSingleSchedule(parts[index] ?? '', rule)
      )
      return entries.some((entry) => entry.kind === 'invalid')
        ? { kind: 'invalid' }
        : { kind: 'multi', entries }
    }
    return describeSingleSchedule(trimmed, schedule)
  } catch {
    return { kind: 'invalid' }
  }
}
