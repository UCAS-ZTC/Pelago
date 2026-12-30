// An answer that comes while the employee still finishes the turn it asked in waits in the chat and opens the next
// turn. The end of the running turn is then neither a report nor the result of a workflow step: the work goes on
// with the answer.
const sessions = new Set<string>()

export function markAnswerBehindTurn(sessionId: string): void {
  sessions.add(sessionId)
}

/** True once: for the end of the turn the answer had to wait for. */
export function takeAnswerBehindTurn(sessionId: string): boolean {
  return sessions.delete(sessionId)
}
