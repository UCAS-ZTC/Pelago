// ReDoS-safe parser for official HTTP rate-limit response headers & bilingual EN/ZH resetAt hints.
import { parseRetryAfterMs } from './model-fabric-key-cooldown'
import { parseHttpDateMs } from './model-fabric-ratelimit-reset-text'

export {
  isQuotaOrRateLimitBody,
  parseBilingualRateLimitResetAt,
  parseHttpDateMs,
  parseRateLimitResetAtFromText,
  type BilingualResetParseOptions,
  type ParsedResetAtHint
} from './model-fabric-ratelimit-reset-text'

const MAX_HEADER_LEN = 128
const MIN_COOLDOWN_MS = 1_000
const MAX_COOLDOWN_MS = 10 * 60 * 1_000
const NUMBER_RE = /^\d+(?:\.\d+)?$/
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/
const GO_UNIT_MS: Readonly<Record<string, number>> = {
  ns: 1e-6,
  us: 1e-3,
  µs: 1e-3,
  μs: 1e-3,
  ms: 1,
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000
}

export type ParsedRateLimitSnapshot = {
  retryAfterMs?: number
  reqLimit?: number
  reqRemaining?: number
  reqResetAt?: number
  tokLimit?: number
  tokRemaining?: number
  tokResetAt?: number
  unifiedUtilization?: number
  unifiedResetAt?: number
  unifiedRejected?: boolean
  preemptiveCooldownMs?: number
  observedAt: number
}

function readBounded(headers: Headers, name: string): string | null {
  const raw = headers.get(name)
  if (!raw) {
    return null
  }
  const trimmed = raw.trim()
  return trimmed.length > 0 && trimmed.length <= MAX_HEADER_LEN ? trimmed : null
}

function firstBounded(headers: Headers, names: readonly string[]): string | null {
  for (const name of names) {
    const val = readBounded(headers, name)
    if (val !== null) {
      return val
    }
  }
  return null
}

function parseNonNegNumber(raw: string | null): number | undefined {
  if (!raw || !NUMBER_RE.test(raw)) {
    return undefined
  }
  const val = Number(raw)
  return Number.isFinite(val) && val >= 0 ? val : undefined
}

/** Iteratively parses Go-style durations (`1h2m3.5s`, `250ms`, `6m0s`) in O(n) with zero backtracking. */
export function parseGoDurationMs(raw: string): number | null {
  if (!raw || raw.length > MAX_HEADER_LEN) {
    return null
  }
  let idx = 0
  let totalMs = 0
  let matchedAny = false
  while (idx < raw.length) {
    const numStart = idx
    let seenDot = false
    while (idx < raw.length) {
      const ch = raw[idx]!
      if (ch >= '0' && ch <= '9') {
        idx += 1
      } else if (ch === '.' && !seenDot) {
        seenDot = true
        idx += 1
      } else {
        break
      }
    }
    if (idx === numStart || (idx === numStart + 1 && seenDot)) {
      return null
    }
    const num = Number(raw.slice(numStart, idx))
    if (!Number.isFinite(num) || num < 0) {
      return null
    }
    const unitStart = idx
    while (idx < raw.length) {
      const ch = raw[idx]!
      if ((ch >= '0' && ch <= '9') || ch === '.') {
        break
      }
      idx += 1
    }
    const unit = raw.slice(unitStart, idx).toLowerCase()
    const mult = GO_UNIT_MS[unit]
    if (mult === undefined) {
      return null
    }
    totalMs += num * mult
    matchedAny = true
  }
  return matchedAny && Number.isFinite(totalMs) ? Math.ceil(totalMs) : null
}

/** Parses an official reset header (ISO-8601, HTTP-date, Go duration, epoch s/ms, or delta seconds) to epoch ms. */
export function parseRateLimitResetAt(raw: string | null, now: number): number | undefined {
  if (!raw || raw.length > MAX_HEADER_LEN) {
    return undefined
  }
  if (NUMBER_RE.test(raw)) {
    const num = Number(raw)
    if (!Number.isFinite(num) || num < 0) {
      return undefined
    }
    return num >= 1_000_000_000_000
      ? Math.round(num)
      : num >= 1_000_000_000
        ? Math.round(num * 1_000)
        : now + Math.ceil(num * 1_000)
  }
  if (ISO_DATE_RE.test(raw)) {
    const ms = Date.parse(raw)
    return Number.isFinite(ms) ? ms : undefined
  }
  const httpDateMs = parseHttpDateMs(raw)
  if (httpDateMs !== undefined) {
    return httpDateMs
  }
  const goMs = parseGoDurationMs(raw)
  return goMs !== null ? now + goMs : undefined
}

function clampCooldown(ms: number): number {
  return Math.min(Math.max(Math.ceil(ms), MIN_COOLDOWN_MS), MAX_COOLDOWN_MS)
}

const REQ_LIMIT_HDRS = [
  'anthropic-ratelimit-requests-limit',
  'x-ratelimit-limit-requests',
  'x-openai-ratelimit-limit-requests'
]
const REQ_REM_HDRS = [
  'anthropic-ratelimit-requests-remaining',
  'x-ratelimit-remaining-requests',
  'x-openai-ratelimit-remaining-requests'
]
const REQ_RESET_HDRS = [
  'anthropic-ratelimit-requests-reset',
  'x-ratelimit-reset-requests',
  'x-openai-ratelimit-reset-requests'
]
const TOK_LIMIT_HDRS = [
  'anthropic-ratelimit-tokens-limit',
  'x-ratelimit-limit-tokens',
  'x-openai-ratelimit-limit-tokens'
]
const TOK_REM_HDRS = [
  'anthropic-ratelimit-tokens-remaining',
  'x-ratelimit-remaining-tokens',
  'x-openai-ratelimit-remaining-tokens'
]
const TOK_RESET_HDRS = [
  'anthropic-ratelimit-tokens-reset',
  'x-ratelimit-reset-tokens',
  'x-openai-ratelimit-reset-tokens'
]

function minDefined(a: number | undefined, b: number | undefined): number | undefined {
  return a === undefined ? b : b === undefined ? a : Math.min(a, b)
}

function maxDefined(a: number | undefined, b: number | undefined): number | undefined {
  return a === undefined ? b : b === undefined ? a : Math.max(a, b)
}

type TokenBucket = {
  limit?: number
  remaining?: number
  resetAt?: number
}

function readTokenBucket(
  headers: Headers,
  limitNames: readonly string[],
  remainingNames: readonly string[],
  resetNames: readonly string[],
  now: number
): TokenBucket | null {
  const limit = parseNonNegNumber(firstBounded(headers, limitNames))
  const remaining = parseNonNegNumber(firstBounded(headers, remainingNames))
  const resetAt = parseRateLimitResetAt(firstBounded(headers, resetNames), now)
  if (limit === undefined && remaining === undefined && resetAt === undefined) {
    return null
  }
  return { limit, remaining, resetAt }
}

function pickTighterTokenBucket(a: TokenBucket | null, b: TokenBucket | null): TokenBucket | null {
  if (!a) {
    return b
  }
  if (!b) {
    return a
  }
  const aZero = a.remaining === 0
  const bZero = b.remaining === 0
  if (aZero !== bZero) {
    return aZero ? a : b
  }
  if (aZero && bZero) {
    return (b.resetAt ?? 0) > (a.resetAt ?? 0) ? b : a
  }
  const aRatio = a.limit && a.limit > 0 && a.remaining !== undefined ? a.remaining / a.limit : null
  const bRatio = b.limit && b.limit > 0 && b.remaining !== undefined ? b.remaining / b.limit : null
  if (aRatio !== null && bRatio !== null && aRatio !== bRatio) {
    return bRatio < aRatio ? b : a
  }
  if (a.remaining !== undefined && b.remaining !== undefined && a.remaining !== b.remaining) {
    return b.remaining < a.remaining ? b : a
  }
  return a
}

/** Extracts normalized rate-limit telemetry from official HTTP response headers. */
export function parseOfficialRateLimitHeaders(
  headers: Headers,
  now: number = Date.now()
): ParsedRateLimitSnapshot | null {
  const retryMsRaw = parseNonNegNumber(readBounded(headers, 'retry-after-ms'))
  const retryAfterHdr = parseRetryAfterMs(readBounded(headers, 'retry-after'), now)
  const retryAfterMs =
    retryMsRaw !== undefined
      ? clampCooldown(retryMsRaw)
      : retryAfterHdr !== null
        ? retryAfterHdr
        : undefined

  const reqLimit = parseNonNegNumber(firstBounded(headers, REQ_LIMIT_HDRS))
  const reqRemaining = parseNonNegNumber(firstBounded(headers, REQ_REM_HDRS))
  const reqResetAt = parseRateLimitResetAt(firstBounded(headers, REQ_RESET_HDRS), now)
  const combinedTokens = readTokenBucket(headers, TOK_LIMIT_HDRS, TOK_REM_HDRS, TOK_RESET_HDRS, now)
  const inputTokens = readTokenBucket(
    headers,
    ['anthropic-ratelimit-input-tokens-limit'],
    ['anthropic-ratelimit-input-tokens-remaining'],
    ['anthropic-ratelimit-input-tokens-reset'],
    now
  )
  const chosenTok = pickTighterTokenBucket(combinedTokens, inputTokens)
  const tokLimit = chosenTok?.limit
  const tokRemaining = chosenTok?.remaining
  const tokResetAt = chosenTok?.resetAt

  const unifiedStatus = readBounded(headers, 'anthropic-ratelimit-unified-status')?.toLowerCase()
  const unifiedRejected = unifiedStatus === 'rejected' ? true : undefined
  const u5 = parseNonNegNumber(readBounded(headers, 'anthropic-ratelimit-unified-5h-utilization'))
  const u7 = parseNonNegNumber(readBounded(headers, 'anthropic-ratelimit-unified-7d-utilization'))
  const r5 = parseRateLimitResetAt(readBounded(headers, 'anthropic-ratelimit-unified-5h-reset'), now)
  const r7 = parseRateLimitResetAt(readBounded(headers, 'anthropic-ratelimit-unified-7d-reset'), now)
  const rawUtil = maxDefined(u5, u7)
  const unifiedUtilization = rawUtil !== undefined ? Math.min(rawUtil, 1) : undefined
  const repReset = parseRateLimitResetAt(readBounded(headers, 'anthropic-ratelimit-unified-reset'), now)
  const windowReset = (u7 ?? -1) > (u5 ?? -1) ? (r7 ?? r5) : (r5 ?? r7)
  const unifiedResetAt = repReset ?? windowReset

  const exhausted = unifiedRejected === true || reqRemaining === 0 || tokRemaining === 0
  let preemptiveCooldownMs: number | undefined
  if (exhausted) {
    const resetTarget =
      maxDefined(
        unifiedRejected ? unifiedResetAt : undefined,
        maxDefined(reqRemaining === 0 ? reqResetAt : undefined, tokRemaining === 0 ? tokResetAt : undefined)
      ) ?? minDefined(reqResetAt, tokResetAt)
    const fromReset = resetTarget !== undefined && resetTarget > now ? resetTarget - now : undefined
    const chosen = retryAfterMs ?? fromReset
    if (chosen !== undefined && chosen > 0) {
      preemptiveCooldownMs = clampCooldown(chosen)
    }
  }

  const hasAny =
    [retryAfterMs, reqLimit, reqRemaining, tokLimit, tokRemaining, unifiedUtilization].some((v) => v !== undefined) ||
    unifiedRejected === true
  if (!hasAny) {
    return null
  }
  return {
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    ...(reqLimit !== undefined ? { reqLimit } : {}),
    ...(reqRemaining !== undefined ? { reqRemaining } : {}),
    ...(reqResetAt !== undefined ? { reqResetAt } : {}),
    ...(tokLimit !== undefined ? { tokLimit } : {}),
    ...(tokRemaining !== undefined ? { tokRemaining } : {}),
    ...(tokResetAt !== undefined ? { tokResetAt } : {}),
    ...(unifiedUtilization !== undefined ? { unifiedUtilization } : {}),
    ...(unifiedResetAt !== undefined ? { unifiedResetAt } : {}),
    ...(unifiedRejected ? { unifiedRejected: true } : {}),
    ...(preemptiveCooldownMs !== undefined ? { preemptiveCooldownMs } : {}),
    observedAt: now
  }
}
