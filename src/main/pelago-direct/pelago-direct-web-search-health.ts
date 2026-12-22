// Zero-key web search provider circuit breaker and explicit anti-bot / CAPTCHA wall detection.
export type ZeroKeySearchProviderId = 'duckduckgo' | 'bing'

type ProviderHealthState = {
  consecutiveFailures: number
  cooldownUntil: number
  lastLatencyMs: number
  lastFailureReason: string | null
}

const BASE_COOLDOWN_MS = 5 * 60 * 1000
const MAX_COOLDOWN_MS = 30 * 60 * 1000
const healthByProvider = new Map<ZeroKeySearchProviderId, ProviderHealthState>()

export type AntiBotDetectionResult = {
  blocked: boolean
  reason?: string
}

const GENERIC_CHALLENGE_PATTERNS: readonly { re: RegExp; reason: string }[] = [
  {
    re: /<script[^>]+challenges\.cloudflare\.com|\bclass\s*=\s*["'][^"']*(?:cf-challenge|cf-turnstile)/i,
    reason: 'Cloudflare anti-bot challenge'
  },
  {
    re: /<title[^>]*>\s*Just a moment\.{0,3}\s*<\/title>/i,
    reason: 'Cloudflare browser verification wall'
  },
  {
    re: /\bclass\s*=\s*["'][^"']*(?:g-recaptcha|h-captcha)|<script[^>]+(?:arkoselabs|funcaptcha)/i,
    reason: 'CAPTCHA verification wall'
  },
  {
    re: /checking your browser before accessing/i,
    reason: 'Anti-bot browser verification wall'
  },
  {
    re: /unusual traffic from your (?:computer|network)/i,
    reason: 'Automated traffic rate-limit challenge'
  }
]

const DUCKDUCKGO_CHALLENGE_PATTERNS: readonly { re: RegExp; reason: string }[] = [
  { re: /\bid\s*=\s*["']anomaly-modal["']|anomaly\.js/i, reason: 'DuckDuckGo anomaly bot-check challenge' },
  { re: /unfortunately,\s*bots use duckduckgo too/i, reason: 'DuckDuckGo CAPTCHA challenge' },
  { re: /please complete the following challenge/i, reason: 'DuckDuckGo verification challenge' }
]

const BING_CHALLENGE_PATTERNS: readonly { re: RegExp; reason: string }[] = [
  {
    re: /\bid\s*=\s*["']b_captcha["']|\bclass\s*=\s*["'][^"']*b_captcha|please solve the challenge/i,
    reason: 'Bing anti-bot verification challenge'
  },
  { re: /too many requests.*bing/i, reason: 'Bing rate-limit challenge' }
]

/** Detects HTTP/HTML anti-bot challenges or CAPTCHA walls so Pelago reports a clear block instead of "0 results". */
export function detectSearchAntiBotChallenge(
  status: number,
  bodyText: string,
  provider: string
): AntiBotDetectionResult {
  if (status === 202 && provider === 'duckduckgo') {
    return { blocked: true, reason: 'DuckDuckGo returned HTTP 202 anti-bot challenge' }
  }
  if (status === 429) {
    return { blocked: true, reason: `${provider} rate-limited requests (HTTP 429)` }
  }
  if (status === 403 || status === 503) {
    return { blocked: true, reason: `${provider} blocked automated search (HTTP ${status})` }
  }
  const sample = bodyText.slice(0, 64_000)
  if (provider === 'duckduckgo') {
    for (const p of DUCKDUCKGO_CHALLENGE_PATTERNS) {
      if (p.re.test(sample)) {
        return { blocked: true, reason: p.reason }
      }
    }
  }
  if (provider === 'bing') {
    for (const p of BING_CHALLENGE_PATTERNS) {
      if (p.re.test(sample)) {
        return { blocked: true, reason: p.reason }
      }
    }
  }
  for (const p of GENERIC_CHALLENGE_PATTERNS) {
    if (p.re.test(sample)) {
      return { blocked: true, reason: p.reason }
    }
  }
  return { blocked: false }
}

/** Records a successful search response and clears any circuit-breaker cooldown. */
export function recordSearchProviderSuccess(
  provider: ZeroKeySearchProviderId,
  latencyMs: number
): void {
  healthByProvider.set(provider, {
    consecutiveFailures: 0,
    cooldownUntil: 0,
    lastLatencyMs: Math.max(0, Math.round(latencyMs)),
    lastFailureReason: null
  })
}

/** Records a timeout/block failure and puts the provider into exponential cooldown (5m -> 15m -> 30m). */
export function recordSearchProviderFailure(
  provider: ZeroKeySearchProviderId,
  reason: string,
  now = Date.now()
): void {
  const prev = healthByProvider.get(provider)
  const failures = (prev?.consecutiveFailures ?? 0) + 1
  const multiplier = Math.min(6, 3 ** Math.min(failures - 1, 2))
  const cooldownMs = Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * multiplier)
  healthByProvider.set(provider, {
    consecutiveFailures: failures,
    cooldownUntil: now + cooldownMs,
    lastLatencyMs: prev?.lastLatencyMs ?? 0,
    lastFailureReason: reason.slice(0, 200)
  })
}

/**
 * Orders zero-key providers so healthy/faster providers run first and recently timed-out or blocked
 * providers are moved to the back (preventing repeated 12s stalls in regions where one engine is unreachable).
 */
export function orderZeroKeyProvidersByHealth(
  providers: readonly ZeroKeySearchProviderId[],
  now = Date.now()
): ZeroKeySearchProviderId[] {
  const healthy: ZeroKeySearchProviderId[] = []
  const cooling: { id: ZeroKeySearchProviderId; cooldownUntil: number }[] = []
  for (const id of providers) {
    const state = healthByProvider.get(id)
    if (state && state.cooldownUntil > now) {
      cooling.push({ id, cooldownUntil: state.cooldownUntil })
    } else {
      healthy.push(id)
    }
  }
  healthy.sort((a, b) => {
    const la = healthByProvider.get(a)?.lastLatencyMs ?? 0
    const lb = healthByProvider.get(b)?.lastLatencyMs ?? 0
    if (la > 0 && lb > 0) {
      return la - lb
    }
    return 0
  })
  cooling.sort((a, b) => a.cooldownUntil - b.cooldownUntil)
  return [...healthy, ...cooling.map((c) => c.id)]
}

/** Resets in-memory search provider health state (for deterministic unit tests). */
export function resetWebSearchHealthForTests(): void {
  healthByProvider.clear()
}
