// Rate-limit utilization, `Pace` headroom/reset evaluation, and AbortSignal-cancellable backoff.
import type { ParsedRateLimitSnapshot } from './model-fabric-ratelimit-headers'

const PACE_MIN_HEADROOM_RATIO = 0.05
export const PACE_MAX_WAIT_MS = 5_000

export function utilizationOf(snap: ParsedRateLimitSnapshot | null, now: number): number {
  if (!snap) {
    return 0
  }
  let maxUtil = 0
  if (
    snap.unifiedUtilization !== undefined &&
    (snap.unifiedResetAt === undefined || snap.unifiedResetAt > now)
  ) {
    maxUtil = Math.max(maxUtil, snap.unifiedUtilization)
  }
  if (
    snap.reqLimit &&
    snap.reqLimit > 0 &&
    snap.reqRemaining !== undefined &&
    (snap.reqResetAt === undefined || snap.reqResetAt > now)
  ) {
    maxUtil = Math.max(maxUtil, 1 - snap.reqRemaining / snap.reqLimit)
  }
  if (
    snap.tokLimit &&
    snap.tokLimit > 0 &&
    snap.tokRemaining !== undefined &&
    (snap.tokResetAt === undefined || snap.tokResetAt > now)
  ) {
    maxUtil = Math.max(maxUtil, 1 - snap.tokRemaining / snap.tokLimit)
  }
  return Math.min(Math.max(maxUtil, 0), 1)
}

/** Computes max reset delay across ONLY rate-limit dimensions currently blocking `pace`. */
export function blockingResetDelayMs(
  snap: ParsedRateLimitSnapshot | null,
  approxInputTokens: number,
  now: number
): number | null {
  if (!snap) {
    return null
  }
  const delays: number[] = []
  const reqActive = snap.reqResetAt === undefined || snap.reqResetAt > now
  const tokActive = snap.tokResetAt === undefined || snap.tokResetAt > now
  const uniActive = snap.unifiedResetAt === undefined || snap.unifiedResetAt > now

  const uniBlocked =
    uniActive &&
    (Boolean(snap.unifiedRejected) ||
      (snap.unifiedUtilization !== undefined &&
        1 - snap.unifiedUtilization < PACE_MIN_HEADROOM_RATIO))
  if (uniBlocked) {
    if (snap.unifiedResetAt === undefined || snap.unifiedResetAt <= now) {
      return null
    }
    delays.push(snap.unifiedResetAt - now)
  }
  const reqBlocked =
    reqActive &&
    Boolean(snap.reqLimit && snap.reqLimit > 0) &&
    snap.reqRemaining !== undefined &&
    snap.reqRemaining / snap.reqLimit! < PACE_MIN_HEADROOM_RATIO
  if (reqBlocked) {
    if (snap.reqResetAt === undefined || snap.reqResetAt <= now) {
      return null
    }
    delays.push(snap.reqResetAt - now)
  }
  const tokRatioBlocked =
    tokActive &&
    Boolean(snap.tokLimit && snap.tokLimit > 0) &&
    snap.tokRemaining !== undefined &&
    snap.tokRemaining / snap.tokLimit! < PACE_MIN_HEADROOM_RATIO
  const tokFitBlocked =
    tokActive &&
    approxInputTokens > 0 &&
    snap.tokRemaining !== undefined &&
    snap.tokRemaining < approxInputTokens
  if (tokRatioBlocked || tokFitBlocked) {
    if (snap.tokResetAt === undefined || snap.tokResetAt <= now) {
      return null
    }
    delays.push(snap.tokResetAt - now)
  }
  return delays.length > 0 ? Math.max(...delays) : null
}

export function canPaceCandidate(
  snap: ParsedRateLimitSnapshot | null,
  approxInputTokens: number,
  now: number
): boolean {
  if (!snap) {
    return true
  }
  if (snap.unifiedRejected && (snap.unifiedResetAt === undefined || snap.unifiedResetAt > now)) {
    return false
  }
  if (1 - utilizationOf(snap, now) < PACE_MIN_HEADROOM_RATIO) {
    return false
  }
  return !(
    approxInputTokens > 0 &&
    snap.tokRemaining !== undefined &&
    (snap.tokResetAt === undefined || snap.tokResetAt > now) &&
    snap.tokRemaining < approxInputTokens
  )
}

/** Waits up to `ms` milliseconds, cancelling immediately if `signal` aborts. */
export function waitCancellable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (ms <= 0) {
    return Promise.resolve(!signal?.aborted)
  }
  if (signal?.aborted) {
    return Promise.resolve(false)
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer)
      resolve(false)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve(true)
    }, ms)
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
