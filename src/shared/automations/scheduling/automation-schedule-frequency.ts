// Single source of truth for detecting high-frequency schedules (>4 runs within any 60-minute window),
// including combinations of multiple rules (e.g. "*/15 * * * *" + "7,22,37,52 * * * *").
import { normalizeSingleScheduleCase, splitAutomationScheduleRules } from './automation-schedule-multi'
import { nextAutomationOccurrenceAfter } from './automation-schedule-occurrences'
import { parseSchedule } from './automation-schedule-parsing'

export const MAX_UNAPPROVED_RUNS_PER_HOUR = 4

const ONE_HOUR_MS = 60 * 60 * 1000
const ONE_DAY_MS = 24 * ONE_HOUR_MS
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS
const THIRTY_ONE_DAYS_MS = 31 * ONE_DAY_MS
const DEFAULT_SCAN_START_UTC = Date.UTC(2026, 0, 5, 0, 0) // Monday 00:00 UTC
const MAX_SCAN_STEPS = 2_000

function presetToComparableRule(part: string): string {
  switch (part.trim().toLowerCase()) {
    case 'hourly':
      return '0 * * * *'
    case 'daily':
      return '0 9 * * *'
    case 'weekdays':
      return '0 9 * * 1-5'
    case 'weekly':
      return '0 9 * * 1'
    default:
      return normalizeSingleScheduleCase(part).trim()
  }
}

function scanHorizonMsForRules(rules: readonly string[]): number {
  let horizon = ONE_DAY_MS
  for (const rule of rules) {
    const fields = rule.split(/\s+/)
    if (fields.length === 5) {
      const dom = fields[2]!
      const mon = fields[3]!
      const dow = fields[4]!
      if (dom !== '*' || mon !== '*') {
        return THIRTY_ONE_DAYS_MS
      }
      if (dow !== '*') {
        horizon = Math.max(horizon, SEVEN_DAYS_MS)
      }
      continue
    }
    const upper = rule.toUpperCase()
    if (upper.includes('FREQ=MONTHLY') || upper.includes('BYMONTHDAY=')) {
      return THIRTY_ONE_DAYS_MS
    }
    if (upper.includes('FREQ=WEEKLY') || upper.includes('BYDAY=')) {
      horizon = Math.max(horizon, SEVEN_DAYS_MS)
    }
  }
  return horizon
}

function nextOccurrenceAcrossRules(
  rules: readonly string[],
  dtstart: number,
  afterMs: number
): number | null {
  let earliest: number | null = null
  for (const rule of rules) {
    const next = nextAutomationOccurrenceAfter(rule, dtstart, afterMs, 'UTC')
    if (next !== null && (earliest === null || next < earliest)) {
      earliest = next
    }
  }
  return earliest
}

/**
 * Returns true when one or more schedule rules (cron, RRULE, preset, or `|`-joined multi-rule)
 * fire more than `maxPerHour` times within any 60-minute sliding window.
 */
export function exceedsMaxRunsPerHour(
  schedules: string | readonly string[],
  maxPerHour = MAX_UNAPPROVED_RUNS_PER_HOUR,
  referenceNow = DEFAULT_SCAN_START_UTC
): boolean {
  const rawList = typeof schedules === 'string' ? [schedules] : schedules
  const parts = rawList
    .flatMap((entry) => splitAutomationScheduleRules(entry))
    .map(presetToComparableRule)
    .filter(Boolean)
  if (parts.length === 0) {
    return false
  }

  const validRules: string[] = []
  for (const part of parts) {
    try {
      parseSchedule(part)
      validRules.push(part)
    } catch {
      // Never runs: the command refuses it and says how to write it, so there is nothing to ask about.
    }
  }
  if (validRules.length === 0) {
    return false
  }

  const first = nextOccurrenceAcrossRules(validRules, referenceNow, referenceNow - 1)
  if (first === null) {
    return false
  }
  const horizonEnd = first + scanHorizonMsForRules(validRules)
  const window: number[] = [first]
  let cursor = first

  for (let step = 0; step < MAX_SCAN_STEPS; step += 1) {
    const next = nextOccurrenceAcrossRules(validRules, referenceNow, cursor)
    if (next === null || next > horizonEnd) {
      break
    }
    cursor = next
    window.push(next)
    while (window.length > 0 && next - window[0]! >= ONE_HOUR_MS) {
      window.shift()
    }
    if (window.length > maxPerHour) {
      return true
    }
  }
  return false
}

/**
 * Evaluates CLI / native-tool schedule inputs (repeated `--trigger`/`--schedule` plus repeated
 * `--time` values) against the >4 runs/hour threshold using the same occurrence engine.
 */
export function exceedsMaxRunsPerHourFromInputs(input: {
  triggers?: readonly string[]
  times?: readonly string[]
  day?: string | null
  maxPerHour?: number
}): boolean {
  const triggers = (input.triggers ?? []).map((v) => v.trim()).filter(Boolean)
  const times = (input.times ?? []).map((v) => v.trim()).filter(Boolean)
  const maxPerHour = input.maxPerHour ?? MAX_UNAPPROVED_RUNS_PER_HOUR

  const expanded: string[] = []
  const timeToCronMinuteHour = (value: string): { hour: number; minute: number } | null => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(value)
    if (!m) {
      return null
    }
    const hour = Number(m[1])
    const minute = Number(m[2])
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
      return null
    }
    return { hour, minute }
  }

  const PRESET_NAMES = new Set(['daily', 'weekdays', 'weekly', 'hourly'])
  const expandPresetWithTimes = (presetName: string, rawTimes: readonly string[]): void => {
    const dow = presetName === 'weekdays' ? '1-5' : presetName === 'weekly' ? '1' : '*'
    for (const rawTime of rawTimes) {
      const parsed = timeToCronMinuteHour(rawTime)
      if (!parsed) {
        continue
      }
      expanded.push(
        presetName === 'hourly'
          ? `${parsed.minute} * * * *`
          : `${parsed.minute} ${parsed.hour} * * ${dow}`
      )
    }
  }

  if (times.length === 0) {
    expanded.push(...triggers)
  } else if (triggers.length === 0) {
    expandPresetWithTimes('daily', times)
  } else if (triggers.length === 1) {
    const preset = triggers[0]!.toLowerCase()
    if (PRESET_NAMES.has(preset)) {
      expandPresetWithTimes(preset, times)
    } else {
      expanded.push(triggers[0]!)
    }
  } else {
    // Multiple triggers with times: keep every non-preset trigger verbatim so high-frequency crons are never dropped.
    triggers.forEach((raw, idx) => {
      const preset = raw.toLowerCase()
      if (PRESET_NAMES.has(preset)) {
        const paired = times.length === triggers.length ? [times[idx]!] : times
        expandPresetWithTimes(preset, paired)
      } else {
        expanded.push(raw)
      }
    })
  }

  return exceedsMaxRunsPerHour(expanded, maxPerHour)
}
