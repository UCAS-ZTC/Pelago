// ReDoS-safe, ASCII-clean bilingual (EN + ZH) quota/rate-limit resetAt time parser.
import {
  defaultOffsetMinutes,
  parseHttpDateMs,
  parseUtcOffsetMinutes,
  resolveNextClockWithOffset,
  strictUtcDateTimeMs,
  wallPartsInTz,
  zonedClockToMs,
  type BilingualResetParseOptions
} from './model-fabric-ratelimit-tz'

export { parseHttpDateMs, type BilingualResetParseOptions } from './model-fabric-ratelimit-tz'

const MAX_TEXT_SCAN_CHARS = 4_096
const MS_SEC = 1_000
const MS_MIN = 60_000
const MS_HOUR = 3_600_000

export type ParsedResetAtHint = {
  resetAtMs: number
  resetAtIso: string
  delayMs: number
  source:
    | 'retry_after'
    | 'relative_en'
    | 'relative_zh'
    | 'unix_epoch'
    | 'iso_datetime'
    | 'http_date'
    | 'clock_iana'
    | 'clock_utc_offset'
    | 'clock_local'
    | 'datetime_zh'
}

// Strictly ASCII-only regex literals (\uXXXX escapes for CJK/Unicode so headless orcad stays ASCII-clean).
const CJK_CONTEXT_RE = /[\u3400-\u9fff\uf900-\ufaff]/
const RETRY_AFTER_TEXT_RE =
  /\bretry[-_\s]?after\s*[:=]\s*(\d+(?:\.\d+)?)\s*(ms|s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?)?\b/i
const RELATIVE_EN_RE =
  /\b(?:try again|retry|resets?|available|wait|please wait)\s+(?:in\s+|after\s+|for\s+)?(?:(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)(?:\s*(?:,|and)\s*|\s*)?)?(?:(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)(?:\s*(?:,|and)\s*|\s*)?)?(?:(\d+(?:\.\d+)?)\s*(?:seconds?|secs?|s))?(?=$|[^A-Za-z0-9])/gi
const RELATIVE_ZH_RE =
  /(?:\u8bf7\u4e8e|\u8bf7\u5728|\u8bf7\u7b49\u5f85|\u7b49\u5f85|\u7ea6|\u5927\u7ea6)?\s*(?:(\d+(?:\.\d+)?)\s*(?:\u4e2a)?\u5c0f\u65f6\s*)?(?:(\d+(?:\.\d+)?)\s*\u5206(?:\u949f)?\s*)?(?:(\d+(?:\.\d+)?)\s*\u79d2(?:\u949f)?\s*)?(?:\u4e4b)?\u540e(?:\u518d|\u53ef)?(?:\u91cd\u8bd5|\u8bd5|\u91cd\u7f6e|\u6062\u590d|\u8bbf\u95ee|\u8bf7\u6c42)/g
const RELATIVE_ZH_WAIT_RE =
  /(?:\u8bf7\u7b49\u5f85|\u7b49\u5f85|\u7a0d\u5019)\s*(?:(\d+(?:\.\d+)?)\s*(?:\u4e2a)?\u5c0f\u65f6\s*)?(?:(\d+(?:\.\d+)?)\s*\u5206(?:\u949f)?\s*)?(?:(\d+(?:\.\d+)?)\s*\u79d2(?:\u949f)?)?/g
const UNIX_RESET_FIELD_RE = /"(?:reset_at|resetAt|retry_at|retryAt|ratelimit_reset)"\s*:\s*(\d{10,13})\b/
const ISO_EMBEDDED_RE =
  /(?:before|after|until|at|resets?(?:\s+at)?|\u8bf7\u4e8e|\u5c06\u4e8e|\u4e8e|\u81f3)?\s*(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d{1,6})?\s*(?:(Z)(?![A-Za-z0-9])|\(?\s*(?:UTC|GMT)\s*([+-]\d{1,2})?(?::?(\d{2}))?\s*\)?|([+-]\d{2}):?(\d{2})|\(?\s*(\u5317\u4eac\u65f6\u95f4|CST(?![A-Za-z0-9]))\s*\)?)?/gi
const ZH_DATETIME_RE =
  /(\d{4})[\u5e74/](\d{1,2})[\u6708/](\d{1,2})\u65e5?\s*(\d{1,2})[:\u70b9\u65f6](\d{2})(?:[:\u5206](\d{2}))?\s*(?:\(?\s*(?:(?:UTC|GMT)\s*([+-]\d{1,2})(?::?(\d{2}))?|(\u5317\u4eac\u65f6\u95f4|CST(?![A-Za-z0-9])))\s*\)?)?/gi
const IANA_CLOCK_RE =
  /(?:before|after|until|try again\s+(?:at|after)|resets?(?:\s+at)?|\u8bf7\u4e8e|\u5c06\u4e8e)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*\(([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)+)\)/i
const UTC_CLOCK_RE =
  /(?:before|after|until|at|resets?(?:\s+at)?|\u8bf7\u4e8e|\u5c06\u4e8e)\s*(\d{1,2})(?::(\d{2}))?(?::(\d{2}))?\s*(am|pm)?\s*\(?\s*(?:UTC|GMT)\s*([+-]\d{1,2})?(?::?(\d{2}))?\s*\)?/i
const ZH_CLOCK_RE =
  /(?:\u8bf7\u4e8e|\u5c06\u4e8e|\u4e8e)?\s*(\u4eca\u5929|\u4eca\u65e5|\u660e\u5929|\u660e\u65e5)?\s*(\d{1,2})(?:[:\uff1a](\d{2})(?:[:\uff1a](\d{2}))?|\u70b9(\d{1,2})\u5206?)\s*(?:\u4e4b)?(?:\u540e(?:\u518d|\u53ef)?(?:\u91cd\u8bd5|\u8bd5|\u6062\u590d|\u8bbf\u95ee)|\u91cd\u7f6e|\u6062\u590d)/
const EN_BARE_CLOCK_RE =
  /\b(?:try again|retry|resets?)\s+(?:after|at|until)\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?\b/i
const QUOTA_OR_RATELIMIT_BODY_RE =
  /rate[-_\s]?limit|too many requests|quota (?:has been )?exceeded|insufficient_quota|usage[-_\s]?limit|\u8bf7\u6c42\u8fc7\u4e8e\u9891\u7e41|\u8bbf\u95ee\u8fc7\u4e8e\u9891\u7e41|\u9650\u6d41|\u989d\u5ea6\u5df2\u7528\u5b8c|\u7528\u91cf\u5df2\u8fbe\u4e0a\u9650|\u4f59\u989d\u4e0d\u8db3|\u65e0\u53ef\u7528\u6e20\u9053|\u540e\u91cd\u8bd5/i

function buildHint(resetAtMs: number, now: number, source: ParsedResetAtHint['source']): ParsedResetAtHint | null {
  if (!Number.isFinite(resetAtMs)) {
    return null
  }
  const rounded = Math.round(resetAtMs)
  return { resetAtMs: rounded, resetAtIso: new Date(rounded).toISOString(), delayMs: Math.max(0, rounded - now), source }
}

function applyMeridiem(hour: number, meridiem: string | undefined): number {
  const ap = meridiem?.toLowerCase()
  if (ap === 'pm' && hour < 12) {
    return hour + 12
  }
  return ap === 'am' && hour === 12 ? 0 : hour
}

function firstPositiveDurationMs(text: string, re: RegExp): number | null {
  for (const m of text.matchAll(re)) {
    if (!m[1] && !m[2] && !m[3]) {
      continue
    }
    const ms =
      (m[1] ? Number(m[1]) * MS_HOUR : 0) +
      (m[2] ? Number(m[2]) * MS_MIN : 0) +
      (m[3] ? Number(m[3]) * MS_SEC : 0)
    if (Number.isFinite(ms) && ms > 0) {
      return ms
    }
  }
  return null
}

/** Disambiguates `CST` (+480 China Standard Time in CJK context vs -360 US Central Standard Time in English). */
function resolveNamedTzOffsetMinutes(label: string, fullText: string): number {
  if (label === '\u5317\u4eac\u65f6\u95f4') {
    return 480
  }
  return CJK_CONTEXT_RE.test(fullText) ? 480 : -360
}

export function isQuotaOrRateLimitBody(text: string): boolean {
  return QUOTA_OR_RATELIMIT_BODY_RE.test(text.slice(0, MAX_TEXT_SCAN_CHARS))
}

/** Parses bilingual (EN + ZH) rate-limit/quota reset hints into a precise epoch timestamp. */
export function parseBilingualRateLimitResetAt(
  rawText: string,
  now: number = Date.now(),
  options?: BilingualResetParseOptions
): ParsedResetAtHint | null {
  const text = rawText.slice(0, MAX_TEXT_SCAN_CHARS)
  if (!text.trim()) {
    return null
  }
  const ra = RETRY_AFTER_TEXT_RE.exec(text)
  if (ra?.[1]) {
    const n = Number(ra[1])
    if (Number.isFinite(n) && n > 0) {
      const u = (ra[2] ?? '').toLowerCase()
      const mult = u === 'ms' ? 1 : u.startsWith('h') ? MS_HOUR : u.startsWith('m') ? MS_MIN : MS_SEC
      return buildHint(now + n * mult, now, 'retry_after')
    }
  }
  const unixField = UNIX_RESET_FIELD_RE.exec(text)
  if (unixField?.[1]) {
    const n = Number(unixField[1])
    if (Number.isFinite(n) && n > 0) {
      return buildHint(n >= 1_000_000_000_000 ? n : n * MS_SEC, now, 'unix_epoch')
    }
  }
  const httpMs = parseHttpDateMs(text)
  if (httpMs !== undefined) {
    return buildHint(httpMs, now, 'http_date')
  }
  const relZhMs =
    firstPositiveDurationMs(text, RELATIVE_ZH_RE) ?? firstPositiveDurationMs(text, RELATIVE_ZH_WAIT_RE)
  if (relZhMs !== null) {
    return buildHint(now + relZhMs, now, 'relative_zh')
  }
  const relEnMs = firstPositiveDurationMs(text, RELATIVE_EN_RE)
  if (relEnMs !== null) {
    return buildHint(now + relEnMs, now, 'relative_en')
  }
  let sawInvalidExplicitDate = false
  for (const iso of text.matchAll(ISO_EMBEDDED_RE)) {
    const base = strictUtcDateTimeMs(
      Number(iso[1]),
      Number(iso[2]),
      Number(iso[3]),
      Number(iso[4]),
      Number(iso[5]),
      iso[6] ? Number(iso[6]) : 0
    )
    if (base === null) {
      sawInvalidExplicitDate = true
      continue
    }
    let offMin: number | null = 0
    if (iso[7]) {
      offMin = 0
    } else if (iso[8]) {
      offMin = parseUtcOffsetMinutes(iso[8], iso[9])
    } else if (iso[10]) {
      offMin = parseUtcOffsetMinutes(iso[10], iso[11])
    } else if (iso[12]) {
      offMin = resolveNamedTzOffsetMinutes(iso[12], text)
    } else if (!/(?:UTC|GMT)/i.test(iso[0])) {
      offMin = defaultOffsetMinutes(now, options)
    }
    if (offMin !== null) {
      return buildHint(base - offMin * MS_MIN, now, 'iso_datetime')
    }
  }
  for (const zhDate of text.matchAll(ZH_DATETIME_RE)) {
    const base = strictUtcDateTimeMs(
      Number(zhDate[1]),
      Number(zhDate[2]),
      Number(zhDate[3]),
      Number(zhDate[4]),
      Number(zhDate[5]),
      zhDate[6] ? Number(zhDate[6]) : 0
    )
    if (base === null) {
      sawInvalidExplicitDate = true
      continue
    }
    const offMin = zhDate[7]
      ? parseUtcOffsetMinutes(zhDate[7], zhDate[8])
      : zhDate[9]
        ? resolveNamedTzOffsetMinutes(zhDate[9], text)
        : defaultOffsetMinutes(now, options)
    if (offMin !== null) {
      return buildHint(base - offMin * MS_MIN, now, 'datetime_zh')
    }
  }
  if (sawInvalidExplicitDate) {
    return null
  }
  const iana = IANA_CLOCK_RE.exec(text)
  if (iana?.[1] && (iana[2] || iana[3]) && iana[4]) {
    const h = applyMeridiem(Number(iana[1]), iana[3])
    const m = iana[2] ? Number(iana[2]) : 0
    const tz = iana[4].trim()
    const ref = h <= 23 && m <= 59 ? wallPartsInTz(now, tz) : null
    if (ref) {
      let cand = zonedClockToMs(ref.year, ref.month, ref.day, h, m, tz)
      if (cand !== null && cand <= now) {
        const nextDay = new Date(Date.UTC(ref.year, ref.month - 1, ref.day + 1))
        cand = zonedClockToMs(nextDay.getUTCFullYear(), nextDay.getUTCMonth() + 1, nextDay.getUTCDate(), h, m, tz)
      }
      if (cand !== null) {
        return buildHint(cand, now, 'clock_iana')
      }
    }
  }
  const utcClock = UTC_CLOCK_RE.exec(text)
  if (utcClock?.[1] && (utcClock[2] || utcClock[4])) {
    const h = applyMeridiem(Number(utcClock[1]), utcClock[4])
    const m = utcClock[2] ? Number(utcClock[2]) : 0
    const s = utcClock[3] ? Number(utcClock[3]) : 0
    const offMin = parseUtcOffsetMinutes(utcClock[5], utcClock[6])
    const at = offMin !== null ? resolveNextClockWithOffset(now, h, m, s, offMin) : null
    if (at !== null) {
      return buildHint(at, now, 'clock_utc_offset')
    }
  }
  const zhClock = ZH_CLOCK_RE.exec(text)
  if (zhClock?.[2]) {
    const h = Number(zhClock[2])
    const m = zhClock[3] ? Number(zhClock[3]) : zhClock[5] ? Number(zhClock[5]) : 0
    const s = zhClock[4] ? Number(zhClock[4]) : 0
    const dayShift = zhClock[1] === '\u660e\u5929' || zhClock[1] === '\u660e\u65e5' ? 1 : 0
    const at = resolveNextClockWithOffset(now, h, m, s, defaultOffsetMinutes(now, options), dayShift)
    if (at !== null) {
      return buildHint(at, now, 'clock_local')
    }
  }
  const enBare = EN_BARE_CLOCK_RE.exec(text)
  if (enBare?.[1] && enBare[2]) {
    const h = applyMeridiem(Number(enBare[1]), enBare[4])
    const at = resolveNextClockWithOffset(now, h, Number(enBare[2]), enBare[3] ? Number(enBare[3]) : 0, defaultOffsetMinutes(now, options))
    if (at !== null) {
      return buildHint(at, now, 'clock_local')
    }
  }
  return null
}

/** Convenience wrapper returning the parsed resetAt epoch ms (or undefined). */
export function parseRateLimitResetAtFromText(
  text: string,
  now: number = Date.now(),
  options?: BilingualResetParseOptions
): number | undefined {
  return parseBilingualRateLimitResetAt(text, now, options)?.resetAtMs
}
