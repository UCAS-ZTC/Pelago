// Timezone, offset clock, strict calendar date, and RFC 7231 HTTP-date helpers for bilingual resetAt parsing.
const MS_MIN = 60_000
const MS_DAY = 86_400_000

const MONTH_INDEX: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12
}

const HTTP_DATE_EMBEDDED_RE =
  /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+(\d{2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+GMT\b/

export type BilingualResetParseOptions = {
  /** East-positive UTC offset in minutes (e.g. `+480` for UTC+8) when a bare clock omits timezone. */
  defaultUtcOffsetMinutes?: number
}

export function defaultOffsetMinutes(now: number, options?: BilingualResetParseOptions): number {
  if (
    options?.defaultUtcOffsetMinutes !== undefined &&
    Number.isFinite(options.defaultUtcOffsetMinutes)
  ) {
    return options.defaultUtcOffsetMinutes
  }
  return -new Date(now).getTimezoneOffset()
}

/** Validates an exact Gregorian calendar date + clock (rejecting rollovers such as Feb 31 -> Mar 3). */
export function strictUtcDateTimeMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0
): number | null {
  if (
    !Number.isInteger(year) ||
    year < 1970 ||
    year > 2200 ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 31 ||
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59 ||
    !Number.isInteger(second) ||
    second < 0 ||
    second > 59
  ) {
    return null
  }
  const ms = Date.UTC(year, month - 1, day, hour, minute, second, 0)
  const check = new Date(ms)
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    return null
  }
  return ms
}

/** Parses signed UTC hour+minute offsets accurately, including negative zero-hour offsets like `-00:30`. */
export function parseUtcOffsetMinutes(
  hourStr: string | undefined,
  minStr?: string | undefined
): number | null {
  if (!hourStr) {
    return 0
  }
  const trimmed = hourStr.trim()
  const sign = trimmed.startsWith('-') ? -1 : 1
  const absH = Math.abs(Number(trimmed))
  const absM = minStr ? Number(minStr) : 0
  if (!Number.isFinite(absH) || !Number.isFinite(absM) || absH > 14 || absM > 59) {
    return null
  }
  return sign * (absH * 60 + absM)
}

export function parseHttpDateMs(raw: string): number | undefined {
  const m = HTTP_DATE_EMBEDDED_RE.exec(raw.trim())
  if (!m?.[1] || !m[2] || !m[3] || !m[4] || !m[5] || !m[6]) {
    return undefined
  }
  const month = MONTH_INDEX[m[2].toLowerCase()]
  if (!month) {
    return undefined
  }
  const ms = strictUtcDateTimeMs(
    Number(m[3]),
    month,
    Number(m[1]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6])
  )
  return ms !== null ? ms : undefined
}

export function wallPartsInTz(
  epochMs: number,
  tz: string
): { year: number; month: number; day: number; hour: number; minute: number; second: number } | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    }).formatToParts(new Date(epochMs))
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? Number.NaN)
    const vals = {
      year: get('year'),
      month: get('month'),
      day: get('day'),
      hour: get('hour'),
      minute: get('minute'),
      second: get('second')
    }
    return Object.values(vals).some((n) => !Number.isFinite(n)) ? null : vals
  } catch {
    return null
  }
}

/**
 * Resolves a local wall-clock time in an IANA timezone to UTC epoch ms.
 * Nonexistent DST spring-forward times shift FORWARD across the gap (never backwards).
 */
export function zonedClockToMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string
): number | null {
  const want = strictUtcDateTimeMs(year, month, day, hour, minute, 0)
  if (want === null) {
    return null
  }
  let guess = want
  for (let i = 0; i < 3; i += 1) {
    const p = wallPartsInTz(guess, tz)
    if (!p) {
      return null
    }
    const curWall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0)
    const diff = want - curWall
    if (diff === 0) {
      return guess
    }
    guess += diff
  }
  const finalParts = wallPartsInTz(guess, tz)
  if (!finalParts) {
    return null
  }
  const finalWall = Date.UTC(
    finalParts.year,
    finalParts.month - 1,
    finalParts.day,
    finalParts.hour,
    finalParts.minute,
    finalParts.second,
    0
  )
  // DST spring-forward nonexistent wall clock: shift forward across the gap instead of backward.
  if (finalWall < want) {
    return guess + (want - finalWall)
  }
  return guess
}

export function resolveNextClockWithOffset(
  now: number,
  hour: number,
  minute: number,
  second: number,
  offsetMinutes: number,
  dayShift = 0
): number | null {
  if (
    !Number.isInteger(hour) ||
    hour < 0 ||
    hour > 23 ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 59 ||
    !Number.isInteger(second) ||
    second < 0 ||
    second > 59
  ) {
    return null
  }
  const shiftedNow = new Date(now + offsetMinutes * MS_MIN)
  let at =
    Date.UTC(
      shiftedNow.getUTCFullYear(),
      shiftedNow.getUTCMonth(),
      shiftedNow.getUTCDate() + dayShift,
      hour,
      minute,
      second
    ) -
    offsetMinutes * MS_MIN
  if (dayShift === 0) {
    while (at <= now) {
      at += MS_DAY
    }
    while (at - now > MS_DAY) {
      at -= MS_DAY
    }
  }
  return at
}
