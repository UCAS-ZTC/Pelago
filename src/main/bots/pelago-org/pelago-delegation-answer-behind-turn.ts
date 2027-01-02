// An answer that comes while the employee still finishes the turn it asked in waits in the chat and opens the next
// turn. The end of the running turn is then neither a report nor the result of a workflow step: the work goes on
// with the answer.
const sessions = new Set<string>()
/** Chats with a turn that asked and whose end was not looked at yet. It may have ended a moment ago all the same. */
const asking = new Set<string>()

export function noteTurnAsks(sessionId: string): void {
  asking.add(sessionId)
}

export const isAskingTurnUnfinished = (sessionId: string): boolean => asking.has(sessionId)

export function markAnswerBehindTurn(sessionId: string): void {
  sessions.add(sessionId)
}

/** It did not get there after all. */
export function unmarkAnswerBehindTurn(sessionId: string): void {
  sessions.delete(sessionId)
}

/** True once: for the end of the turn the answer had to wait for. */
export function takeAnswerBehindTurn(sessionId: string): boolean {
  asking.delete(sessionId)
  return sessions.delete(sessionId)
}
