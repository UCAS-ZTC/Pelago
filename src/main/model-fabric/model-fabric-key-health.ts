// Per-key runtime telemetry (EWMA TTFB, decayed errors, inflight, rate-limit headroom) & ordering.
import type { ModelFabricKeyStrategy } from '../../shared/model-fabric/model-fabric-routing-schemas'
import {
  PACE_MAX_WAIT_MS,
  blockingResetDelayMs,
  canPaceCandidate,
  utilizationOf
} from './model-fabric-pace-evaluator'
export {
  PACE_MAX_WAIT_MS,
  blockingResetDelayMs,
  canPaceCandidate,
  utilizationOf,
  waitCancellable
} from './model-fabric-pace-evaluator'
import type { ParsedRateLimitSnapshot } from './model-fabric-ratelimit-headers'

const EWMA_ALPHA = 0.3
const ERROR_DECAY_HALF_LIFE_MS = 120_000
const DEFAULT_TTFB_MS = 800
const MAX_TRACKED_KEYS = 2048

export type CandidateHealthState = {
  ewmaTtfbMs: number
  errorScore: number
  errorUpdatedAt: number
  inflight: number
  rateLimit: ParsedRateLimitSnapshot | null
}

function decayedError(state: CandidateHealthState, now: number): number {
  if (state.errorScore <= 0) {
    return 0
  }
  const elapsed = Math.max(0, now - state.errorUpdatedAt)
  return state.errorScore * 0.5 ** (elapsed / ERROR_DECAY_HALF_LIFE_MS)
}

export class KeyHealthTracker {
  private readonly states = new Map<string, CandidateHealthState>()
  private readonly cursors = new Map<string, number>()

  private keyOf(providerId: string, keyId: string): string {
    return `${providerId}\0${keyId}`
  }

  private getOrCreate(providerId: string, keyId: string, now: number): CandidateHealthState {
    const id = this.keyOf(providerId, keyId)
    let state = this.states.get(id)
    if (!state) {
      if (this.states.size >= MAX_TRACKED_KEYS) {
        const oldest = this.states.keys().next().value
        if (oldest !== undefined) {
          this.states.delete(oldest)
        }
      }
      state = {
        ewmaTtfbMs: DEFAULT_TTFB_MS,
        errorScore: 0,
        errorUpdatedAt: now,
        inflight: 0,
        rateLimit: null
      }
      this.states.set(id, state)
    }
    return state
  }

  snapshot(providerId: string, keyId: string): CandidateHealthState | null {
    return this.states.get(this.keyOf(providerId, keyId)) ?? null
  }

  beginInflight(providerId: string, keyId: string, now: number = Date.now()): void {
    this.getOrCreate(providerId, keyId, now).inflight += 1
  }

  endInflight(providerId: string, keyId: string): void {
    const state = this.states.get(this.keyOf(providerId, keyId))
    if (state && state.inflight > 0) {
      state.inflight -= 1
    }
  }

  recordSuccess(providerId: string, keyId: string, ttfbMs: number, now: number = Date.now()): void {
    const state = this.getOrCreate(providerId, keyId, now)
    if (Number.isFinite(ttfbMs) && ttfbMs >= 0) {
      state.ewmaTtfbMs = EWMA_ALPHA * ttfbMs + (1 - EWMA_ALPHA) * state.ewmaTtfbMs
    }
    state.errorScore = decayedError(state, now) * 0.5
    state.errorUpdatedAt = now
  }

  recordFailure(providerId: string, keyId: string, weight = 1, now: number = Date.now()): void {
    const state = this.getOrCreate(providerId, keyId, now)
    state.errorScore = decayedError(state, now) + weight
    state.errorUpdatedAt = now
  }

  recordRateLimit(providerId: string, keyId: string, snap: ParsedRateLimitSnapshot): void {
    const state = this.getOrCreate(providerId, keyId, snap.observedAt)
    state.rateLimit = snap
  }

  clearProvider(providerId: string): void {
    const prefix = `${providerId}\0`
    for (const k of this.states.keys()) {
      if (k.startsWith(prefix)) {
        this.states.delete(k)
      }
    }
    this.cursors.delete(providerId)
  }

  smartScore(providerId: string, keyId: string, now: number = Date.now()): number {
    const state = this.states.get(this.keyOf(providerId, keyId))
    if (!state) {
      return DEFAULT_TTFB_MS
    }
    const util = utilizationOf(state.rateLimit, now)
    const utilPenalty = util >= 0.8 ? (util - 0.75) * 12_000 : 0
    return (
      state.ewmaTtfbMs + state.inflight * 1_500 + decayedError(state, now) * 4_000 + utilPenalty
    )
  }

  /** Permutes ready candidate indices using `Order`/`Rotate`/`Smart`/`Pace` while respecting sticky pin. */
  orderCandidates<T>(params: {
    scopeId: string
    strategy: ModelFabricKeyStrategy
    items: readonly T[]
    idOf: (item: T) => { providerId: string; keyId: string }
    stickyIndex: number
    approxInputTokens?: number
    now?: number
  }): { ordered: T[]; paceWaitMs: number } {
    const { scopeId, strategy, items, idOf, stickyIndex } = params
    const now = params.now ?? Date.now()
    const approxIn = params.approxInputTokens ?? 0
    if (items.length <= 1) {
      if (items.length === 1 && strategy === 'pace') {
        const ref = idOf(items[0]!)
        const snap = this.snapshot(ref.providerId, ref.keyId)?.rateLimit ?? null
        if (!canPaceCandidate(snap, approxIn, now)) {
          const resetMs = blockingResetDelayMs(snap, approxIn, now)
          if (resetMs !== null && resetMs > 0 && resetMs <= PACE_MAX_WAIT_MS) {
            return { ordered: [...items], paceWaitMs: resetMs }
          }
        }
      }
      return { ordered: [...items], paceWaitMs: 0 }
    }

    const indices = items.map((_, idx) => idx)
    const hasSticky = stickyIndex >= 0 && stickyIndex < items.length
    let paceWaitMs = 0

    if (strategy === 'order') {
      if (hasSticky && stickyIndex !== 0) {
        indices.splice(stickyIndex, 1)
        indices.unshift(stickyIndex)
      }
      return { ordered: indices.map((i) => items[i]!), paceWaitMs: 0 }
    }

    if (strategy === 'rotate') {
      if (hasSticky) {
        // Warm cache hit: keep rotation cursor stationary so other sessions stay balanced.
        const rest = indices.filter((i) => i !== stickyIndex)
        const start = (this.cursors.get(scopeId) ?? 0) % Math.max(1, rest.length)
        const rotated = [...rest.slice(start), ...rest.slice(0, start)]
        return { ordered: [items[stickyIndex]!, ...rotated.map((i) => items[i]!)], paceWaitMs: 0 }
      }
      const cursor = (this.cursors.get(scopeId) ?? 0) % indices.length
      this.cursors.set(scopeId, (cursor + 1) % indices.length)
      const rotated = [...indices.slice(cursor), ...indices.slice(0, cursor)]
      return { ordered: rotated.map((i) => items[i]!), paceWaitMs: 0 }
    }

    if (strategy === 'smart') {
      indices.sort((a, b) => {
        const ra = idOf(items[a]!)
        const rb = idOf(items[b]!)
        return (
          this.smartScore(ra.providerId, ra.keyId, now) -
            this.smartScore(rb.providerId, rb.keyId, now) || a - b
        )
      })
      if (hasSticky) {
        const stickyRef = idOf(items[stickyIndex]!)
        const stickyUtil = utilizationOf(
          this.snapshot(stickyRef.providerId, stickyRef.keyId)?.rateLimit ?? null,
          now
        )
        if (stickyUtil < 0.95) {
          const pos = indices.indexOf(stickyIndex)
          if (pos > 0) {
            indices.splice(pos, 1)
            indices.unshift(stickyIndex)
          }
        }
      }
      return { ordered: indices.map((i) => items[i]!), paceWaitMs: 0 }
    }

    // `pace`: prefer candidates with >= 5% headroom and sufficient remaining token quota.
    const paced: number[] = []
    const tight: number[] = []
    for (const idx of indices) {
      const ref = idOf(items[idx]!)
      const snap = this.snapshot(ref.providerId, ref.keyId)?.rateLimit ?? null
      if (canPaceCandidate(snap, approxIn, now)) {
        paced.push(idx)
      } else {
        tight.push(idx)
      }
    }
    const sortByHeadroom = (a: number, b: number, preferSoonestReset = false): number => {
      const ra = idOf(items[a]!)
      const rb = idOf(items[b]!)
      const sa = this.snapshot(ra.providerId, ra.keyId)
      const sb = this.snapshot(rb.providerId, rb.keyId)
      const rla = sa?.rateLimit ?? null
      const rlb = sb?.rateLimit ?? null
      if (preferSoonestReset) {
        const da = blockingResetDelayMs(rla, approxIn, now) ?? Number.POSITIVE_INFINITY
        const db = blockingResetDelayMs(rlb, approxIn, now) ?? Number.POSITIVE_INFINITY
        if (da !== db) {
          return da - db
        }
      }
      const ua = utilizationOf(rla, now)
      const ub = utilizationOf(rlb, now)
      return ua - ub || (sa?.inflight ?? 0) - (sb?.inflight ?? 0) || a - b
    }
    paced.sort((a, b) => sortByHeadroom(a, b, false))
    tight.sort((a, b) => sortByHeadroom(a, b, true))
    if (paced.length === 0) {
      let soonest: number | null = null
      for (const idx of tight) {
        const ref = idOf(items[idx]!)
        const ms = blockingResetDelayMs(
          this.snapshot(ref.providerId, ref.keyId)?.rateLimit ?? null,
          approxIn,
          now
        )
        if (ms !== null && ms > 0 && (soonest === null || ms < soonest)) {
          soonest = ms
        }
      }
      if (soonest !== null && soonest <= PACE_MAX_WAIT_MS) {
        paceWaitMs = soonest
      }
    } else if (hasSticky && paced.includes(stickyIndex)) {
      const pos = paced.indexOf(stickyIndex)
      if (pos > 0) {
        paced.splice(pos, 1)
        paced.unshift(stickyIndex)
      }
    }
    return { ordered: [...paced, ...tight].map((i) => items[i]!), paceWaitMs }
  }
}
