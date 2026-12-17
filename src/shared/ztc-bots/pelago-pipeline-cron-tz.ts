// Timezone formatting and DST-safe wall-clock navigation helpers for Pelago Cron scheduling.
const WEEKDAY_MAP = new Map<string, number>([
  ['Sun', 0],
  ['Mon', 1],
  ['Tue', 2],
  ['Wed', 3],
  ['Thu', 4],
  ['Fri', 5],
  ['Sat', 6]
])

export const CRON_MINUTE_MS = 60_000
const MAX_FORMATTER_CACHE = 32
const formatterCache = new Map<string, Intl.DateTimeFormat>()

export type CronWallParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  dow: number
}

function getTimezoneFormatter(timezone: string): Intl.DateTimeFormat {
  const existing = formatterCache.get(timezone)
  if (existing) {
    formatterCache.delete(timezone)
    formatterCache.set(timezone, existing)
    return existing
  }
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hourCycle: 'h23'
  })
  if (formatterCache.size >= MAX_FORMATTER_CACHE) {
    const oldest = formatterCache.keys().next().value
    if (oldest !== undefined) {
      formatterCache.delete(oldest)
    }
  }
  formatterCache.set(timezone, fmt)
  return fmt
}

export function validateCronTimezone(timezone: string | null | undefined): string | null {
  if (!timezone || !timezone.trim()) {
    return null
  }
  const trimmed = timezone.trim()
  if (trimmed.length > 64) {
    throw new Error('Timezone identifier is too long.')
  }
  try {
    getTimezoneFormatter(trimmed)
    return trimmed
  } catch {
    throw new Error(`Invalid IANA timezone: "${trimmed}".`)
  }
}

export function readCronWallParts(tsMs: number, timezone: string | null): CronWallParts {
  const date = new Date(tsMs)
  if (!timezone) {
    return {
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
      hour: date.getHours(),
      minute: date.getMinutes(),
      dow: date.getDay()
    }
  }
  let year = 1970,
    month = 1,
    day = 1,
    hour = 0,
    minute = 0,
    dow = 0
  for (const part of getTimezoneFormatter(timezone).formatToParts(date)) {
    switch (part.type) {
      case 'year':
        year = Number.parseInt(part.value, 10)
        break
      case 'month':
        month = Number.parseInt(part.value, 10)
        break
      case 'day':
        day = Number.parseInt(part.value, 10)
        break
      case 'hour': {
        const h = Number.parseInt(part.value, 10)
        hour = h === 24 ? 0 : h
        break
      }
      case 'minute':
        minute = Number.parseInt(part.value, 10)
        break
      case 'weekday':
        dow = WEEKDAY_MAP.get(part.value) ?? 0
        break
    }
  }
  return { year, month, day, hour, minute, dow }
}

export function cronWallTupleEquals(a: CronWallParts, b: CronWallParts): boolean {
  return (
    a.year === b.year &&
    a.month === b.month &&
    a.day === b.day &&
    a.hour === b.hour &&
    a.minute === b.minute
  )
}

/** True when `cursor` falls on the second (post-fallback) occurrence of an ambiguous DST wall-clock minute. */
export function isRepeatedDstWallMinute(
  cursor: number,
  wall: CronWallParts,
  tz: string | null
): boolean {
  return (
    cronWallTupleEquals(wall, readCronWallParts(cursor - 60 * CRON_MINUTE_MS, tz)) ||
    cronWallTupleEquals(wall, readCronWallParts(cursor - 30 * CRON_MINUTE_MS, tz))
  )
}

/** Halves a multi-minute jump if a DST spring-forward overshoots past the start of the target day/hour. */
export function safeCronJumpForward(
  cursor: number,
  current: CronWallParts,
  requestedMinutes: number,
  mode: 'day' | 'hour',
  tz: string | null
): number {
  let jump = Math.max(1, requestedMinutes)
  const expectedNextHour = (current.hour + 1) % 24
  while (jump > 1) {
    const landing = readCronWallParts(cursor + jump * CRON_MINUTE_MS, tz)
    const overshot =
      mode === 'day'
        ? (landing.day !== current.day || landing.month !== current.month) &&
          (landing.hour > 0 || landing.minute > 0)
        : landing.hour !== current.hour && (landing.hour !== expectedNextHour || landing.minute > 0)
    if (!overshot) {
      return cursor + jump * CRON_MINUTE_MS
    }
    jump = Math.floor(jump / 2)
  }
  return cursor + CRON_MINUTE_MS
}
