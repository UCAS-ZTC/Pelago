// In-memory per-key cooldown tracking and `Order` key selection for pre-first-byte failover.
import type { ActiveKeySecret } from './model-fabric-provider-store'

const MIN_COOLDOWN_MS = 1_000
const MAX_RETRY_AFTER_MS = 10 * 60 * 1_000
const SWEEP_THRESHOLD = 256
const FAILOVER_STATUS_CODES = new Set([429, 500, 502, 503, 504, 529])
const IMF_FIXDATE_RE = /^[A-Za-z]{3},\s+\d{2}\s+[A-Za-z]{3}\s+\d{4}\s+\d{2}:\d{2}:\d{2}\s+GMT$/

export function isFailoverStatusCode(status: number): boolean {
  return FAILOVER_STATUS_CODES.has(status)
}

/** Parses HTTP `Retry-After` (delta-seconds or IMF-fixdate), clamped to `1s..10m`. */
export function parseRetryAfterMs(
  headerValue: string | null,
  now: number = Date.now()
): number | null {
  if (!headerValue) {
    return null
  }
  const trimmed = headerValue.trim()
  if (!trimmed) {
    return null
  }
  if (/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(trimmed)) {
    const seconds = Number(trimmed)
    if (Number.isNaN(seconds) || seconds < 0) {
      return null
    }
    if (!Number.isFinite(seconds)) {
      return MAX_RETRY_AFTER_MS
    }
    return Math.min(Math.max(Math.ceil(seconds * 1000), MIN_COOLDOWN_MS), MAX_RETRY_AFTER_MS)
  }
  if (!IMF_FIXDATE_RE.test(trimmed)) {
    return null
  }
  const targetMs = Date.parse(trimmed)
  if (!Number.isFinite(targetMs)) {
    return null
  }
  const delta = targetMs - now
  return delta <= 0 ? MIN_COOLDOWN_MS : Math.min(delta, MAX_RETRY_AFTER_MS)
}

export class KeyCooldownTracker {
  private readonly byProvider = new Map<string, Map<string, number>>()
  private totalEntries = 0

  markCooldown(
    providerId: string,
    keyId: string,
    durationMs: number,
    now: number = Date.now()
  ): void {
    if (!Number.isFinite(durationMs) || !Number.isFinite(now)) {
      return
    }
    if (this.totalEntries >= SWEEP_THRESHOLD) {
      this.sweepExpired(now)
    }
    const clamped = Math.min(Math.max(Math.round(durationMs), MIN_COOLDOWN_MS), MAX_RETRY_AFTER_MS)
    let inner = this.byProvider.get(providerId)
    if (!inner) {
      inner = new Map()
      this.byProvider.set(providerId, inner)
    }
    if (!inner.has(keyId)) {
      this.totalEntries += 1
    }
    inner.set(keyId, now + clamped)
  }

  clearKey(providerId: string, keyId: string): void {
    const inner = this.byProvider.get(providerId)
    if (inner?.delete(keyId)) {
      this.totalEntries = Math.max(0, this.totalEntries - 1)
      if (inner.size === 0) {
        this.byProvider.delete(providerId)
      }
    }
  }

  clearProvider(providerId: string): void {
    const inner = this.byProvider.get(providerId)
    if (inner) {
      this.totalEntries = Math.max(0, this.totalEntries - inner.size)
      this.byProvider.delete(providerId)
    }
  }

  cooldownRemainingMs(providerId: string, keyId: string, now: number = Date.now()): number {
    const inner = this.byProvider.get(providerId)
    const until = inner?.get(keyId)
    if (until === undefined) {
      return 0
    }
    if (!Number.isFinite(until) || until <= now) {
      this.clearKey(providerId, keyId)
      return 0
    }
    return until - now
  }

  private sweepExpired(now: number): void {
    for (const [providerId, inner] of this.byProvider) {
      for (const [keyId, until] of inner) {
        if (!Number.isFinite(until) || until <= now) {
          inner.delete(keyId)
          this.totalEntries = Math.max(0, this.totalEntries - 1)
        }
      }
      if (inner.size === 0) {
        this.byProvider.delete(providerId)
      }
    }
  }

  /** Selects ordered non-cooled keys up to `maxAttempts`; if all are cooled, returns soonest-expiring key. */
  selectOrderedKeys(
    providerId: string,
    keys: readonly ActiveKeySecret[],
    maxAttempts: number,
    now: number = Date.now()
  ): ActiveKeySecret[] {
    if (keys.length === 0) {
      return []
    }
    const safeMax = Number.isFinite(maxAttempts) ? Math.floor(maxAttempts) : 1
    const limit = Math.max(1, Math.min(safeMax, keys.length))
    const ready: ActiveKeySecret[] = []
    let soonest: { entry: ActiveKeySecret; remaining: number } | null = null

    for (const entry of keys) {
      const remaining = this.cooldownRemainingMs(providerId, entry.keyId, now)
      if (remaining === 0) {
        ready.push(entry)
        if (ready.length >= limit) {
          break
        }
      } else if (!soonest || remaining < soonest.remaining) {
        soonest = { entry, remaining }
      }
    }
    return ready.length > 0 ? ready : soonest ? [soonest.entry] : []
  }
}
