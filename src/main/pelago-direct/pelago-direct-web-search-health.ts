// Zero-key web search provider circuit breaker, region prior, disk persistence, and anti-bot/empty-shell detection.
import { mkdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import { defaultModelFabricDataDir } from '../model-fabric/model-fabric-key-vault'

export type ZeroKeySearchProviderId = 'duckduckgo' | 'bing'

type ProviderHealthState = {
  consecutiveFailures: number
  cooldownUntil: number
  lastLatencyMs: number
  successCount: number
  failureCount: number
  lastFailureReason: string | null
}

const BASE_COOLDOWN_MS = 5 * 60 * 1000
const MAX_COOLDOWN_MS = 30 * 60 * 1000
const HEALTH_FILE_NAME = 'pelago-web-search-health.json'
const CN_TIMEZONES = new Set(['Asia/Shanghai', 'Asia/Chongqing', 'Asia/Harbin', 'Asia/Urumqi', 'Asia/Hong_Kong', 'Asia/Macau', 'Asia/Taipei'])

const healthByProvider = new Map<ZeroKeySearchProviderId, ProviderHealthState>()
let hydratedFromDisk = false
let hydratePromise: Promise<void> | null = null
let persistenceDisabledForTests = false
let flushTimer: ReturnType<typeof setTimeout> | null = null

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

const GENUINE_EMPTY_MARKERS: Readonly<Record<ZeroKeySearchProviderId, RegExp>> = {
  bing: /\bb_no\b|\bid\s*=\s*["']b_results["']|there are no results for|\u6ca1\u6709\u627e\u5230\u4e0e|\u672a\u627e\u5230\u76f8\u5173\u7ed3\u679c/i,
  duckduckgo: /\bno-results\b|\bresult--no-results\b|\bid\s*=\s*["']links["']|no results\./i
}

const SUSPICIOUS_SHELL_RE =
  /<meta[^>]+http-equiv\s*=\s*["']refresh["']|window\.location|consent\.|cookie\s*consent|<noscript[^>]*>[\s\S]{0,200}javascript/i

function resolveHealthFilePath(): string {
  return join(defaultModelFabricDataDir(), HEALTH_FILE_NAME)
}

function schedulePersistHealth(): void {
  if (persistenceDisabledForTests || process.env.VITEST || process.env.NODE_ENV === 'test') {
    return
  }
  if (flushTimer) {
    return
  }
  flushTimer = setTimeout(() => {
    flushTimer = null
    const filePath = resolveHealthFilePath()
    const payload = JSON.stringify({
      version: 1,
      providers: Object.fromEntries(healthByProvider.entries())
    })
    void mkdir(dirname(filePath), { recursive: true })
      .then(() => writeFileDurable(durableWriteTempPath(filePath), filePath, payload, 0o600))
      .catch(() => undefined)
  }, 500)
  flushTimer.unref?.()
}

/** Lazily loads persisted search provider cooldown/latency stats once per process (single-flight, never clobbering live entries). */
export function hydrateWebSearchHealthOnce(now = Date.now()): Promise<void> {
  if (hydratedFromDisk || persistenceDisabledForTests || process.env.VITEST || process.env.NODE_ENV === 'test') { return Promise.resolve() }
  if (hydratePromise) { return hydratePromise }
  hydratePromise = (async () => {
    try {
      const raw = await readFile(resolveHealthFilePath(), 'utf8')
      const parsed = JSON.parse(raw) as { providers?: Record<string, Partial<ProviderHealthState>> }
      if (!parsed?.providers || typeof parsed.providers !== 'object') {
        return
      }
      for (const id of ['duckduckgo', 'bing'] as const) {
        if (healthByProvider.has(id)) { continue }
        const entry = parsed.providers[id]
        if (!entry || typeof entry !== 'object') { continue }
        const cooldownUntil =
          typeof entry.cooldownUntil === 'number' && Number.isFinite(entry.cooldownUntil)
            ? Math.min(entry.cooldownUntil, now + MAX_COOLDOWN_MS)
            : 0
        healthByProvider.set(id, {
          consecutiveFailures: Math.max(0, Math.floor(entry.consecutiveFailures ?? 0)),
          cooldownUntil,
          lastLatencyMs: Math.max(0, Math.round(entry.lastLatencyMs ?? 0)),
          successCount: Math.max(0, Math.floor(entry.successCount ?? 0)),
          failureCount: Math.max(0, Math.floor(entry.failureCount ?? 0)),
          lastFailureReason: typeof entry.lastFailureReason === 'string' ? entry.lastFailureReason.slice(0, 200) : null
        })
      }
    } catch {
      // Missing or unreadable cache file is harmless on fresh boot.
    } finally {
      hydratedFromDisk = true
      hydratePromise = null
    }
  })()
  return hydratePromise
}

/** Region-aware default ordering: CN/CJK timezones & locales prioritize Bing ahead of DuckDuckGo. */
export function defaultZeroKeyProviderOrder(
  override?: { timeZone?: string; locale?: string }
): ZeroKeySearchProviderId[] {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions()
    const tz = override?.timeZone ?? resolved.timeZone ?? ''
    const loc = (override?.locale ?? resolved.locale ?? '').toLowerCase()
    if (CN_TIMEZONES.has(tz) || loc.startsWith('zh-cn') || loc === 'zh') {
      return ['bing', 'duckduckgo']
    }
  } catch {
    // Fallback below.
  }
  return ['duckduckgo', 'bing']
}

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
  const sample = bodyText.slice(0, 512_000)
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

/**
 * Distinguishes a genuine "0 search hits" page from a suspicious HTTP 200 empty JS/consent/redirect shell
 * that contains neither result containers nor empty-result markers.
 */
export function detectSuspiciousEmptySearchHtml(
  bodyText: string,
  provider: ZeroKeySearchProviderId
): AntiBotDetectionResult {
  // Scan up to 512 KiB because live Bing `<head>` blocks routinely exceed 64 KiB before `#b_results`/`b_no`.
  const sample = bodyText.slice(0, 512_000)
  if (GENUINE_EMPTY_MARKERS[provider].test(sample)) {
    return { blocked: false }
  }
  if (SUSPICIOUS_SHELL_RE.test(sample) || sample.trim().length < 500) {
    return {
      blocked: true,
      reason: `${provider} returned an empty JS/consent shell with no search result containers`
    }
  }
  if (/<script\b/i.test(sample) && !/<ol\b|<div[^>]+result/i.test(sample)) {
    return {
      blocked: true,
      reason: `${provider} returned a script-only shell without readable HTML search results`
    }
  }
  return { blocked: false }
}

/** Records a successful search response and clears any circuit-breaker cooldown. */
export function recordSearchProviderSuccess(
  provider: ZeroKeySearchProviderId,
  latencyMs: number
): void {
  const prev = healthByProvider.get(provider)
  const cleanLatency = Math.max(0, Math.round(latencyMs))
  const smoothed =
    prev && prev.lastLatencyMs > 0
      ? Math.round(prev.lastLatencyMs * 0.6 + cleanLatency * 0.4)
      : cleanLatency
  healthByProvider.set(provider, {
    consecutiveFailures: 0,
    cooldownUntil: 0,
    lastLatencyMs: smoothed,
    successCount: (prev?.successCount ?? 0) + 1,
    failureCount: prev?.failureCount ?? 0,
    lastFailureReason: null
  })
  schedulePersistHealth()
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
    successCount: prev?.successCount ?? 0,
    failureCount: (prev?.failureCount ?? 0) + 1,
    lastFailureReason: reason.slice(0, 200)
  })
  schedulePersistHealth()
}

function providerScore(id: ZeroKeySearchProviderId): number {
  const state = healthByProvider.get(id)
  if (!state) {
    return 0
  }
  const total = state.successCount + state.failureCount
  const successRate = total > 0 ? state.successCount / total : 0.5
  const latencyPenalty = state.lastLatencyMs > 0 ? Math.min(1, state.lastLatencyMs / 10_000) * 0.35 : 0
  return successRate - latencyPenalty
}

/** Splits zero-key providers into active healthy providers (ranked by reliability/latency) and cooling providers. */
export function partitionZeroKeyProvidersByHealth(
  providers: readonly ZeroKeySearchProviderId[],
  now = Date.now()
): { healthy: ZeroKeySearchProviderId[]; cooling: ZeroKeySearchProviderId[] } {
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
    const hasA = healthByProvider.has(a)
    const hasB = healthByProvider.has(b)
    if (hasA && hasB) {
      return providerScore(b) - providerScore(a)
    }
    return 0
  })
  cooling.sort((a, b) => a.cooldownUntil - b.cooldownUntil)
  return { healthy, cooling: cooling.map((c) => c.id) }
}

/** Orders zero-key providers so healthy/faster providers run first and cooling providers sit at the back. */
export function orderZeroKeyProvidersByHealth(
  providers: readonly ZeroKeySearchProviderId[],
  now = Date.now()
): ZeroKeySearchProviderId[] {
  const { healthy, cooling } = partitionZeroKeyProvidersByHealth(providers, now)
  return [...healthy, ...cooling]
}

/** Resets in-memory search provider health state and disables disk I/O for deterministic unit tests. */
export function resetWebSearchHealthForTests(): void {
  persistenceDisabledForTests = true
  hydratedFromDisk = true
  hydratePromise = null
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  healthByProvider.clear()
}
