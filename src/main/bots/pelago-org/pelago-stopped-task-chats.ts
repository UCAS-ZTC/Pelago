// Chats whose task was stopped. Nothing Pelago does by itself starts a turn there any more: no colleague's answer, no
// result of a sub-agent, no wake-up. The owner's own message opens the chat again.
import { readAgentSessionRecordStore } from '../../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import { expandSessionLineageIds } from './pelago-session-lineage-ids'

/** The end of the turn that was stopped is written a moment later; that is nobody speaking. */
const STOP_SETTLES_MS = 30_000

/** `seenTurnAt`: the last turn of the chat when it was stopped; null until it can be read, after a restart. */
type Stopped = { stoppedAt: number; seenTurnAt: number | null }
const stopped = new Map<string, Stopped>()

const lastTurnOf = (sessionId: string) =>
  readAgentSessionRecordStore()?.getRecord(sessionId)?.lastTurn

/** Said again once the chat is at rest, so that the end of its last turn is not taken for a new one. */
export function markTaskChatStopped(sessionId: string, stoppedAt = Date.now()): void {
  for (const id of expandSessionLineageIds(sessionId)) {
    stopped.set(id, { stoppedAt, seenTurnAt: lastTurnOf(id)?.at ?? 0 })
  }
}

/** From the company's records, when the app starts: the chats themselves may not be readable yet. */
export function restoreStoppedTaskChats(
  chats: readonly { sessionId: string; stoppedAt: number }[]
): void {
  for (const { sessionId, stoppedAt } of chats) {
    if (!stopped.has(sessionId)) {
      stopped.set(sessionId, { stoppedAt, seenTurnAt: null })
    }
  }
}

export function reopenTaskChat(sessionId: string): void {
  for (const id of expandSessionLineageIds(sessionId)) {
    stopped.delete(id)
  }
}

/** True until somebody speaks to the chat again. */
export function isStoppedTaskChat(sessionId: string | null | undefined): boolean {
  if (!sessionId || stopped.size === 0) {
    return false
  }
  const entry = expandSessionLineageIds(sessionId)
    .map((id) => stopped.get(id))
    .find((found) => found !== undefined)
  if (!entry) {
    return false
  }
  const turn = lastTurnOf(sessionId)
  if (!turn) {
    return true
  }
  const isStoppedTurn =
    turn.state === 'settled' &&
    turn.outcome === 'cancellation' &&
    turn.at <= Math.max(entry.stoppedAt, entry.seenTurnAt ?? 0) + STOP_SETTLES_MS
  if (entry.seenTurnAt === null && (isStoppedTurn || turn.at <= entry.stoppedAt + STOP_SETTLES_MS)) {
    entry.seenTurnAt = turn.at
  }
  if (isStoppedTurn || turn.at <= (entry.seenTurnAt ?? 0)) {
    return true
  }
  reopenTaskChat(sessionId)
  return false
}

export function clearStoppedTaskChatsForTests(): void {
  stopped.clear()
}
