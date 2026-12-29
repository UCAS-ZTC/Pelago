// Zero-dependency 5-field Cron parser & DST-safe next-run calculator for Pelago SOP Pipeline schedules.
import {
  CRON_MINUTE_MS,
  cronWallTupleEquals,
  isRepeatedDstWallMinute,
  readCronWallParts,
  safeCronJumpForward,
  validateCronTimezone
} from './pelago-pipeline-cron-tz'

export { validateCronTimezone } from './pelago-pipeline-cron-tz'

export type PelagoCronFieldSet = ReadonlySet<number>

export type ParsedPelagoCron = {
  expression: string
  minutes: PelagoCronFieldSet
  hours: PelagoCronFieldSet
  daysOfMonth: PelagoCronFieldSet
  months: PelagoCronFieldSet
  daysOfWeek: PelagoCronFieldSet
  domWildcard: boolean
  dowWildcard: boolean
  hoursWildcard: boolean
}

const CRON_ALIASES = new Map<string, string>([
  ['@every_15m', '*/15 * * * *'],
  ['@every_30m', '*/30 * * * *'],
  ['@hourly', '0 * * * *'],
  ['@daily', '0 9 * * *'],
  ['@weekdays', '0 9 * * 1-5'],
  ['@weekly', '0 9 * * 1']
])

const MAX_DAYS_PER_MONTH: readonly number[] = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const MAX_EXPRESSION_LENGTH = 128
const MAX_PARTS_PER_FIELD = 32
const MAX_SCAN_MINUTES = 4 * 366 * 24 * 60
const MAX_SCAN_ITERATIONS = 4_000

function parseFieldToken(
  token: string,
  min: number,
  max: number,
  normalizeSevenToZero: boolean,
  out: Set<number>
): void {
  const slashIdx = token.indexOf('/')
  let base = token
  let step = 1
  if (slashIdx !== -1) {
    if (token.includes('/', slashIdx + 1)) {
      throw new Error(`Invalid cron step syntax: "${token}".`)
    }
    base = token.slice(0, slashIdx)
    const rawStep = token.slice(slashIdx + 1)
    if (!/^\d{1,3}$/.test(rawStep)) {
      throw new Error(`Invalid cron step value: "${token}".`)
    }
    step = Number.parseInt(rawStep, 10)
    if (!Number.isInteger(step) || step < 1 || step > max - min + 1) {
      throw new Error(`Cron step out of range: "${token}".`)
    }
  }

  let start = min
  let end = max
  const allowedMax = normalizeSevenToZero ? 7 : max
  if (base === '*') {
    start = min
    end = max
  } else if (base.includes('-')) {
    const dashIdx = base.indexOf('-')
    if (base.includes('-', dashIdx + 1)) {
      throw new Error(`Invalid cron range syntax: "${token}".`)
    }
    const rawStart = base.slice(0, dashIdx)
    const rawEnd = base.slice(dashIdx + 1)
    if (!/^\d{1,2}$/.test(rawStart) || !/^\d{1,2}$/.test(rawEnd)) {
      throw new Error(`Invalid cron range bounds: "${token}".`)
    }
    start = Number.parseInt(rawStart, 10)
    end = Number.parseInt(rawEnd, 10)
    if (start < min || end < min || start > allowedMax || end > allowedMax || start > end) {
      throw new Error(`Cron range out of bounds [${min}-${allowedMax}]: "${token}".`)
    }
  } else {
    if (!/^\d{1,2}$/.test(base)) {
      throw new Error(`Invalid cron number: "${token}".`)
    }
    start = Number.parseInt(base, 10)
    if (start < min || start > allowedMax) {
      throw new Error(`Cron value out of bounds [${min}-${allowedMax}]: "${token}".`)
    }
    if (normalizeSevenToZero && start === 7) {
      start = 0
    }
    end = slashIdx === -1 ? start : max
  }

  for (let v = start; v <= end; v += step) {
    out.add(normalizeSevenToZero && v === 7 ? 0 : v)
  }
}

function parseCronField(
  raw: string,
  min: number,
  max: number,
  normalizeSevenToZero = false
): { values: Set<number>; isWildcard: boolean } {
  const parts = raw.split(',')
  if (parts.length === 0 || parts.length > MAX_PARTS_PER_FIELD) {
    throw new Error(`Cron field "${raw}" has an invalid number of entries.`)
  }
  const values = new Set<number>()
  for (const part of parts) {
    if (!part) {
      throw new Error(`Empty cron segment in "${raw}".`)
    }
    parseFieldToken(part, min, max, normalizeSevenToZero, values)
  }
  if (values.size === 0) {
    throw new Error(`Cron field "${raw}" matched no values.`)
  }
  return { values, isWildcard: raw === '*' }
}

function hasReachableMonthDay(parsed: ParsedPelagoCron): boolean {
  if (parsed.domWildcard || !parsed.dowWildcard) {
    return true
  }
  for (const m of parsed.months) {
    const maxDay = MAX_DAYS_PER_MONTH[m] ?? 0
    for (const d of parsed.daysOfMonth) {
      if (d <= maxDay) {
        return true
      }
    }
  }
  return false
}

/** The five fields behind a preset such as `@daily`; any other expression as it is. */
export function expandPipelineCron(expression: string): string {
  const trimmed = expression.trim()
  return CRON_ALIASES.get(trimmed.toLowerCase()) ?? trimmed
}

/** Parses a standard 5-field cron expression (or preset alias) without regex backtracking. */
export function parsePipelineCron(rawExpression: string): ParsedPelagoCron {
  const trimmed = rawExpression.trim()
  if (!trimmed || trimmed.length > MAX_EXPRESSION_LENGTH) {
    throw new Error('Cron expression must be 1–128 characters.')
  }
  const fields = expandPipelineCron(trimmed).split(/\s+/)
  if (fields.length !== 5) {
    throw new Error(
      'Cron expression must have 5 fields (`minute hour day-of-month month day-of-week`) or a supported alias.'
    )
  }
  const [minRaw, hourRaw, domRaw, monRaw, dowRaw] = fields as [string, string, string, string, string]
  const minutes = parseCronField(minRaw, 0, 59)
  const hours = parseCronField(hourRaw, 0, 23)
  const dom = parseCronField(domRaw, 1, 31)
  const months = parseCronField(monRaw, 1, 12)
  const dow = parseCronField(dowRaw, 0, 6, true)

  const parsed: ParsedPelagoCron = {
    expression: trimmed,
    minutes: minutes.values,
    hours: hours.values,
    daysOfMonth: dom.values,
    months: months.values,
    daysOfWeek: dow.values,
    domWildcard: dom.isWildcard,
    dowWildcard: dow.isWildcard,
    hoursWildcard: hours.isWildcard
  }
  if (!hasReachableMonthDay(parsed)) {
    throw new Error('Cron month/day combination never occurs on the calendar.')
  }
  return parsed
}

function matchesDay(parsed: ParsedPelagoCron, day: number, dow: number): boolean {
  if (parsed.domWildcard && parsed.dowWildcard) {
    return true
  }
  if (parsed.domWildcard) {
    return parsed.daysOfWeek.has(dow)
  }
  if (parsed.dowWildcard) {
    return parsed.daysOfMonth.has(day)
  }
  return parsed.daysOfMonth.has(day) || parsed.daysOfWeek.has(dow)
}

/** Computes the next trigger timestamp strictly after `fromMs` (DST spring-forward & fall-back safe). */
export function computeNextPipelineCronRun(
  expression: string,
  fromMs: number,
  timezone?: string | null
): number | null {
  const parsed = parsePipelineCron(expression)
  const tz = validateCronTimezone(timezone)
  const fromWall = readCronWallParts(Math.floor(fromMs / CRON_MINUTE_MS) * CRON_MINUTE_MS, tz)
  const startMinute = Math.floor(fromMs / CRON_MINUTE_MS) * CRON_MINUTE_MS + CRON_MINUTE_MS
  const endTs = startMinute + MAX_SCAN_MINUTES * CRON_MINUTE_MS

  let cursor = startMinute
  let iterations = 0
  while (cursor <= endTs && iterations < MAX_SCAN_ITERATIONS) {
    iterations += 1
    const p = readCronWallParts(cursor, tz)
    if (!parsed.months.has(p.month)) {
      const daysLeft = Math.max(1, (MAX_DAYS_PER_MONTH[p.month] ?? 28) - p.day)
      cursor = safeCronJumpForward(cursor, p, Math.min(daysLeft * 24 * 60, 7 * 24 * 60), 'day', tz)
      continue
    }
    if (!matchesDay(parsed, p.day, p.dow)) {
      const remDay = (23 - p.hour) * 60 + (60 - p.minute)
      cursor = safeCronJumpForward(cursor, p, Math.max(1, Math.min(remDay, 360)), 'day', tz)
      continue
    }
    if (!parsed.hours.has(p.hour)) {
      cursor = safeCronJumpForward(cursor, p, Math.max(1, 60 - p.minute), 'hour', tz)
      continue
    }
    if (!parsed.minutes.has(p.minute)) {
      cursor += CRON_MINUTE_MS
      continue
    }
    if (
      !parsed.hoursWildcard &&
      (cronWallTupleEquals(p, fromWall) || isRepeatedDstWallMinute(cursor, p, tz))
    ) {
      cursor += CRON_MINUTE_MS
      continue
    }
    return cursor
  }
  return null
}

/**
 * Returns the latest cron trigger timestamp inside `[windowStartMs, nowMs]` (inclusive), or `null` if none matched.
 * Parses the cron expression once and scans backwards minute-by-minute (strictly <= 1441 steps, O(1) for frequent crons).
 */
export function computeLatestPipelineCronRunInWindow(
  expression: string,
  windowStartMs: number,
  nowMs: number,
  timezone?: string | null
): number | null {
  if (!Number.isFinite(windowStartMs) || !Number.isFinite(nowMs) || windowStartMs > nowMs) {
    return null
  }
  const parsed = parsePipelineCron(expression)
  const tz = validateCronTimezone(timezone)
  const boundedStart = Math.max(windowStartMs, nowMs - 24 * 60 * CRON_MINUTE_MS)
  const floorMinute = Math.floor(nowMs / CRON_MINUTE_MS) * CRON_MINUTE_MS
  const minMinute = Math.ceil(boundedStart / CRON_MINUTE_MS) * CRON_MINUTE_MS
  let cursor = floorMinute
  for (let steps = 0; steps <= 1440 && cursor >= minMinute; steps += 1) {
    const p = readCronWallParts(cursor, tz)
    if (
      parsed.months.has(p.month) &&
      matchesDay(parsed, p.day, p.dow) &&
      parsed.hours.has(p.hour) &&
      parsed.minutes.has(p.minute) &&
      (parsed.hoursWildcard || !isRepeatedDstWallMinute(cursor, p, tz))
    ) {
      return cursor
    }
    cursor -= CRON_MINUTE_MS
  }
  return null
}

/** Validates cron syntax, timezone, and reachability within a 4-year horizon. */
export function validatePipelineCron(
  expression: string,
  timezone?: string | null,
  nowMs = Date.now()
): { ok: true; nextRunAt: number } | { ok: false; error: string } {
  try {
    const nextRunAt = computeNextPipelineCronRun(expression, nowMs, timezone)
    if (nextRunAt === null) {
      return {
        ok: false,
        error: 'Cron expression never matches any calendar date within the next 4 years.'
      }
    }
    return { ok: true, nextRunAt }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}
