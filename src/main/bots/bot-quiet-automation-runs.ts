// Tracks background automation run sessions whose results route into the bot's Home Chat, so the
// background run's own turn end stays quiet while Home Chat owns unread marking and notification.
import { BoundedMap } from '../../shared/collections/bounded-map'

const MAX_TRACKED_RUN_SESSIONS = 2_000
const quietRunSessions = new BoundedMap<string, true>({ maxEntries: MAX_TRACKED_RUN_SESSIONS })

export function markQuietAutomationRunSession(sessionId: string): void {
  quietRunSessions.set(sessionId, true)
}

export function isQuietAutomationRunSession(sessionId: string): boolean {
  return quietRunSessions.has(sessionId)
}

export function resetQuietAutomationRunSessionsForTests(): void {
  quietRunSessions.clear()
}
