import { cronHasPossibleOccurrence } from './automation-cron-occurrence'
import {
  formatScheduleRefusal,
  type AutomationScheduleRefusalHints
} from './automation-schedule-refusal'
import {
  AUTOMATION_MULTI_SCHEDULE_DELIMITER,
  isMultiAutomationSchedule,
  MAX_AUTOMATION_SCHEDULE_RULES,
  splitAutomationScheduleRules
} from './automation-schedule-multi'
import { canonicalAutomationSchedule } from './automation-schedule-canonical-form'
import {
  parseAutomationRrule,
  parseRrule,
  tryParseAutomationRrule,
  type ParsedRrule
} from './automation-rrule-preset-parse'

import { isClipboardTextByteLengthOverLimit } from '../../clipboard/clipboard-text'
import {
  DAY_NAMES,
  MONTH_NAMES,
  isCronFieldRestricted,
  parseCronField,
  type CronParseOptions
} from './automation-cron-field-parsing'

export { parseAutomationRrule, tryParseAutomationRrule, type ParsedRrule }
export const AUTOMATION_CRON_EXPRESSION_MAX_BYTES = 2 * 1024

export type ParsedCron = {
  kind: 'cron'
  minutes: Set<number>
  hours: Set<number>
  daysOfMonth: Set<number>
  months: Set<number>
  daysOfWeek: Set<number>
  dayOfMonthRestricted: boolean
  dayOfWeekRestricted: boolean
  /** No `*` term in minute or hour: each time names one wall-clock moment, so DST must not skip or repeat it. */
  fixedTime: boolean
}

export type ParsedSingleSchedule = ParsedRrule | ParsedCron
export type ParsedMultiSchedule = {
  kind: 'multi'
  rules: readonly ParsedSingleSchedule[]
}
export type ParsedSchedule = ParsedSingleSchedule | ParsedMultiSchedule
export type { CronParseOptions }

export function parseCronExpression(
  expression: string,
  options: CronParseOptions = {}
): ParsedCron {
  const parts = getAutomationCronExpressionFields(expression, 6)
  if (parts.length !== 5) {
    throw new Error('Cron schedule must have five fields.')
  }
  const [minute, hour, dayOfMonth, month, dayOfWeek] = parts
  const strictInput = options.strictInput ?? false
  return {
    kind: 'cron',
    minutes: parseCronField({
      value: minute,
      min: 0,
      max: 59,
      field: 'minute',
      strictInput
    }),
    hours: parseCronField({ value: hour, min: 0, max: 23, field: 'hour', strictInput }),
    daysOfMonth: parseCronField({
      value: dayOfMonth,
      min: 1,
      max: 31,
      field: 'day of month',
      strictInput
    }),
    months: parseCronField({
      value: month,
      min: 1,
      max: 12,
      field: 'month',
      names: MONTH_NAMES,
      strictInput
    }),
    daysOfWeek: parseCronField({
      value: dayOfWeek,
      min: 0,
      max: 7,
      field: 'day of week',
      names: DAY_NAMES,
      normalize: (value) => (value === 7 ? 0 : value),
      distinctValueCount: 7,
      strictInput
    }),
    dayOfMonthRestricted: isCronFieldRestricted(dayOfMonth),
    dayOfWeekRestricted: isCronFieldRestricted(dayOfWeek),
    fixedTime: isCronFieldRestricted(minute) && isCronFieldRestricted(hour)
  }
}

export function getAutomationCronExpressionFields(expression: string, maxFields = 5): string[] {
  if (isClipboardTextByteLengthOverLimit(expression, AUTOMATION_CRON_EXPRESSION_MAX_BYTES)) {
    return []
  }
  const fields: string[] = []
  let tokenStart = -1
  for (let index = 0; index <= expression.length; index += 1) {
    const isEnd = index === expression.length
    if (!isEnd && !isAutomationCronFieldWhitespace(expression.charCodeAt(index))) {
      if (tokenStart === -1) {
        tokenStart = index
      }
      continue
    }
    if (tokenStart !== -1) {
      fields.push(expression.slice(tokenStart, index))
      tokenStart = -1
      if (fields.length >= maxFields) {
        break
      }
    }
  }
  return fields
}

function isAutomationCronFieldWhitespace(code: number): boolean {
  return (
    code === 32 ||
    (code >= 9 && code <= 13) ||
    code === 160 ||
    code === 5760 ||
    (code >= 8192 && code <= 8202) ||
    code === 8232 ||
    code === 8233 ||
    code === 8239 ||
    code === 8287 ||
    code === 12288 ||
    code === 65279
  )
}

function parseSingleSchedule(
  schedule: string,
  options: CronParseOptions = {}
): ParsedSingleSchedule {
  const trimmed = schedule.trim()
  if (trimmed.includes('=')) {
    return parseRrule(trimmed)
  }
  return parseCronExpression(trimmed, options)
}

export function parseSchedule(schedule: string, options: CronParseOptions = {}): ParsedSchedule {
  const trimmed = schedule.trim()
  if (!isMultiAutomationSchedule(trimmed)) {
    return parseSingleSchedule(trimmed, options)
  }
  const parts = splitAutomationScheduleRules(trimmed)
  if (parts.length > MAX_AUTOMATION_SCHEDULE_RULES) {
    throw new Error(
      `An automation can have at most ${MAX_AUTOMATION_SCHEDULE_RULES} scheduled times.`
    )
  }
  if (parts.some((part) => part.length === 0)) {
    throw new Error('Schedule contains an empty entry.')
  }
  return {
    kind: 'multi',
    rules: parts.map((part) => parseSingleSchedule(part, options))
  }
}

function singleRuleRuns(rule: ParsedSingleSchedule): boolean {
  return rule.kind !== 'cron' || cronHasPossibleOccurrence(rule, Date.now())
}

function scheduleRuns(schedule: string, options: CronParseOptions): boolean {
  try {
    const parsed = parseSchedule(schedule, options)
    return parsed.kind === 'multi'
      ? parsed.rules.every(singleRuleRuns)
      : singleRuleRuns(parsed)
  } catch {
    return false
  }
}

function cronScheduleRuns(schedule: string, options: CronParseOptions): boolean {
  try {
    return cronHasPossibleOccurrence(parseCronExpression(schedule.trim(), options), Date.now())
  } catch {
    return false
  }
}

function findSingleScheduleErrorPart(
  rule: ParsedSingleSchedule
): { valid: true } | { valid: false; ignoredPart: string | null } {
  if (rule.kind === 'cron') {
    return cronHasPossibleOccurrence(rule, Date.now())
      ? { valid: true }
      : { valid: false, ignoredPart: null }
  }
  return rule.ignoredPart === null
    ? { valid: true }
    : { valid: false, ignoredPart: rule.ignoredPart }
}

/** Why new input is refused, naming what is accepted; null when accepted. */
export function getAutomationScheduleInputError(
  schedule: string,
  label = 'Invalid automation trigger.',
  hints: AutomationScheduleRefusalHints = {}
): string | null {
  let ignoredPart: string | null = null
  try {
    const parsed = parseSchedule(schedule, { strictInput: true })
    if (parsed.kind === 'multi') {
      let valid = true
      for (const rule of parsed.rules) {
        const check = findSingleScheduleErrorPart(rule)
        if (!check.valid) {
          valid = false
          ignoredPart = check.ignoredPart
          break
        }
      }
      if (valid) {
        return null
      }
    } else {
      const check = findSingleScheduleErrorPart(parsed)
      if (check.valid) {
        return null
      }
      ignoredPart = check.ignoredPart
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes(`at most ${MAX_AUTOMATION_SCHEDULE_RULES}`)
    ) {
      return `${label} ${error.message}`
    }
    // Unparseable input gets the same refusal, without a named part.
  }
  return formatScheduleRefusal(schedule, label, ignoredPart, hints)
}

/** Accepts a schedule as new input, oversized-step (#15895), non-decimal cron number (#49684) and ignored-part (#45519) refusals included. */
export function isValidAutomationSchedule(schedule: string): boolean {
  return getAutomationScheduleInputError(schedule) === null
}

/** Rebuilds a stored RRULE from the cadence that runs, so new-input checks accept it. */
export function withoutIgnoredRruleParts(schedule: string): string {
  try {
    const rule = parseSchedule(schedule)
    if (rule.kind === 'multi') {
      const cleaned = splitAutomationScheduleRules(schedule)
        .map((part) => withoutIgnoredRruleParts(part))
        .join(AUTOMATION_MULTI_SCHEDULE_DELIMITER)
      return canonicalAutomationSchedule(cleaned)
    }
    if (rule.kind === 'cron' || rule.ignoredPart === null) {
      return schedule
    }
    return [
      `FREQ=${rule.freq}`,
      ...(rule.freq === 'WEEKLY' ? [`BYDAY=${rule.byDay.join(',')}`] : []),
      ...(rule.freq === 'HOURLY' ? [] : [`BYHOUR=${rule.byHour}`]),
      `BYMINUTE=${rule.byMinute}`
    ].join(';')
  } catch {
    return schedule
  }
}

export function isValidAutomationCronSchedule(schedule: string): boolean {
  return cronScheduleRuns(schedule, { strictInput: true })
}

// Read saved/provider-owned schedules under legacy cadence, not new-input step gates, so renames cannot force schedule re-authoring.
export function isRunnableAutomationSchedule(schedule: string): boolean {
  return scheduleRuns(schedule, {})
}

export function isRunnableAutomationCronSchedule(schedule: string): boolean {
  return cronScheduleRuns(schedule, {})
}
