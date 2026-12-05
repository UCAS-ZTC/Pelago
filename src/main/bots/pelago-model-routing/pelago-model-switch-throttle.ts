// Per-session sliding-window anti-thrash throttle for autonomous bot model switches.
export const MAX_AUTO_SWITCHES_PER_WINDOW = 2
const AUTO_SWITCH_WINDOW_MS = 10 * 60 * 1000
const MAX_TRACKED_SWITCH_SESSIONS = 1024

const sessionSwitchTimestamps = new Map<string, number[]>()

/** Checks whether an autonomous switch is within the 2-per-10-min limit without consuming a slot. */
export function canAutoSwitch(
  sessionId: string,
  now = Date.now()
): { allowed: true; remaining: number } | { allowed: false; retryAfterMs: number } {
  const recent = (sessionSwitchTimestamps.get(sessionId) ?? []).filter(
    (ts) => now - ts < AUTO_SWITCH_WINDOW_MS
  )
  if (recent.length >= MAX_AUTO_SWITCHES_PER_WINDOW) {
    sessionSwitchTimestamps.set(sessionId, recent)
    return {
      allowed: false,
      retryAfterMs: Math.max(1000, AUTO_SWITCH_WINDOW_MS - (now - recent[0]))
    }
  }
  return { allowed: true, remaining: MAX_AUTO_SWITCHES_PER_WINDOW - recent.length }
}

/** Records a succeeded autonomous session switch in the 10-minute sliding window. */
export function recordAutoSwitch(sessionId: string, now = Date.now()): void {
  const recent = (sessionSwitchTimestamps.get(sessionId) ?? []).filter(
    (ts) => now - ts < AUTO_SWITCH_WINDOW_MS
  )
  recent.push(now)
  sessionSwitchTimestamps.delete(sessionId)
  if (sessionSwitchTimestamps.size >= MAX_TRACKED_SWITCH_SESSIONS) {
    const oldest = sessionSwitchTimestamps.keys().next().value
    if (oldest !== undefined) {
      sessionSwitchTimestamps.delete(oldest)
    }
  }
  sessionSwitchTimestamps.set(sessionId, recent)
}

/** Combined check + record helper (kept for convenience & invariant tests). */
export function checkAndRecordAutoSwitch(
  sessionId: string,
  now = Date.now()
): { allowed: true; remaining: number } | { allowed: false; retryAfterMs: number } {
  const check = canAutoSwitch(sessionId, now)
  if (!check.allowed) {
    return check
  }
  recordAutoSwitch(sessionId, now)
  return { allowed: true, remaining: Math.max(0, check.remaining - 1) }
}

export function resetAutoSwitchCounterForTest(sessionId?: string): void {
  if (sessionId) {
    sessionSwitchTimestamps.delete(sessionId)
  } else {
    sessionSwitchTimestamps.clear()
  }
}
