// Local-timezone & DST-safe calendar boundaries for Pelago Briefing Home (yesterday-to-today and Mon-Sun weeks).

export type PelagoLocalDayRange = {
  /** Local calendar key `YYYY-MM-DD`. */
  dayKey: string
  /** Inclusive epoch ms of local 00:00:00.000. */
  startMs: number
  /** Exclusive epoch ms of next local day's 00:00:00.000 (23h on spring-forward, 25h on fall-back). */
  endMs: number
}

export type PelagoTwoWeekRanges = {
  /** 14 local days: indices 0..6 = last week Mon..Sun, indices 7..13 = this week Mon..Sun. */
  days: PelagoLocalDayRange[]
  /** 0 = Monday .. 6 = Sunday for `nowMs` in the resolved timezone (today is `days[7 + todayIndex]`). */
  todayIndex: number
}

type CivilDateParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const formatterCache = new Map<string, Intl.DateTimeFormat>()

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
    if (formatterCache.size >= 32) {
      formatterCache.clear()
    }
    formatterCache.set(timeZone, fmt)
  }
  return fmt
}

function getCivilParts(ms: number, timeZone?: string): CivilDateParts {
  if (!timeZone) {
    const d = new Date(ms)
    return {
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      day: d.getDate(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      second: d.getSeconds()
    }
  }
  const parts = getPartsFormatter(timeZone).formatToParts(ms)
  let year = 1970
  let month = 1
  let day = 1
  let hour = 0
  let minute = 0
  let second = 0
  for (const part of parts) {
    const n = Number(part.value)
    if (part.type === 'year') {
      year = n
    } else if (part.type === 'month') {
      month = n
    } else if (part.type === 'day') {
      day = n
    } else if (part.type === 'hour') {
      hour = n === 24 ? 0 : n
    } else if (part.type === 'minute') {
      minute = n
    } else if (part.type === 'second') {
      second = n
    }
  }
  return { year, month, day, hour, minute, second }
}

function civilMidnightMs(year: number, month: number, day: number, timeZone?: string): number {
  if (!timeZone) {
    return new Date(year, month - 1, day, 0, 0, 0, 0).getTime()
  }
  // Normalize calendar overflow/underflow (e.g. day = 0 or day = 32) in UTC civil space first.
  const norm = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0))
  const targetUtc = norm.getTime()
  let guess = targetUtc
  for (let i = 0; i < 3; i += 1) {
    const p = getCivilParts(guess, timeZone)
    const observedUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0)
    const diff = observedUtc - targetUtc
    if (diff === 0) {
      return guess
    }
    guess -= diff
  }
  return guess
}

function formatDayKeyFromYmd(year: number, month: number, day: number): string {
  const norm = new Date(Date.UTC(year, month - 1, day))
  const y = norm.getUTCFullYear()
  const m = String(norm.getUTCMonth() + 1).padStart(2, '0')
  const d = String(norm.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Local `YYYY-MM-DD` date key for `ms` in the system timezone or an explicit IANA timezone. */
export function formatBriefingLocalDayKey(ms: number, timeZone?: string): string {
  const p = getCivilParts(ms, timeZone)
  return formatDayKeyFromYmd(p.year, p.month, p.day)
}

/** Epoch ms of local midnight `deltaDays` relative to `nowMs` (0 = today 00:00, -1 = yesterday 00:00). */
export function getLocalDayStartMs(nowMs: number, deltaDays = 0, timeZone?: string): number {
  const p = getCivilParts(nowMs, timeZone)
  return civilMidnightMs(p.year, p.month, p.day + deltaDays, timeZone)
}

/** ISO weekday index in the resolved timezone: 0 = Monday .. 6 = Sunday. */
export function getLocalIsoWeekdayIndex(nowMs: number, timeZone?: string): number {
  const p = getCivilParts(nowMs, timeZone)
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()
  return (dow + 6) % 7
}

/**
 * Builds 14 exact local calendar day ranges covering last week (Mon..Sun) and this week (Mon..Sun).
 * Safe across DST 23-hour/25-hour days and any local timezone (including UTC+8 and negative offsets).
 */
export function buildTwoWeekLocalDayRanges(nowMs: number, timeZone?: string): PelagoTwoWeekRanges {
  const p = getCivilParts(nowMs, timeZone)
  const todayIndex = getLocalIsoWeekdayIndex(nowMs, timeZone)
  const lastMondayOffset = -(todayIndex + 7)
  const days: PelagoLocalDayRange[] = []
  for (let i = 0; i < 14; i += 1) {
    const dayOffset = lastMondayOffset + i
    const startMs = civilMidnightMs(p.year, p.month, p.day + dayOffset, timeZone)
    const endMs = civilMidnightMs(p.year, p.month, p.day + dayOffset + 1, timeZone)
    days.push({
      dayKey: formatDayKeyFromYmd(p.year, p.month, p.day + dayOffset),
      startMs,
      endMs
    })
  }
  return { days, todayIndex }
}

/** Local system IANA timezone name when available (undefined falls back to local Date math). */
export function resolveBrowserTimeZone(): string | undefined {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof tz === 'string' && tz.trim() ? tz : undefined
  } catch {
    return undefined
  }
}
