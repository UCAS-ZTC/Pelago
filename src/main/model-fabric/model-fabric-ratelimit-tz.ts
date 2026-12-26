// Timezone, offset clock, and RFC 7231 HTTP-date helpers for bilingual rate-limit resetAt parsing.
const MS_MIN = 60_000
const MS_DAY = 86_400_000

const HTTP_DATE_EMBEDDED_RE =
  /\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s+\d{2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{4}\s+\d{2}:\d{2}:\d{2}\s+GMT\b/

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

export function parseHttpDateMs(raw: string): number | undefined {
  const m = HTTP_DATE_EMBEDDED_RE.exec(raw.trim())
  if (!m) {
    return undefined
  }
  const ms = Date.parse(m[0])
  return Number.isFinite(ms) ? ms : undefined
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

export function zonedClockToMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string
): number | null {
  let guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0)
  const want = guess
  for (let i = 0; i < 2; i += 1) {
    const p = wallPartsInTz(guess, tz)
    if (!p) {
      return null
    }
    const diff = want - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0)
    if (diff === 0) {
      break
    }
    guess += diff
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
  if (hour > 23 || minute > 59 || second > 59) {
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
