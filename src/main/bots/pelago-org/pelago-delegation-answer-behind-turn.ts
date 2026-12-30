// An answer that comes while the employee still finishes the turn it asked in waits in the chat and opens the next
// turn. The end of the running turn is then no report: the work goes on with the answer.
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

const sessionsByHost = new WeakMap<PelagoSupervisorDeps, Set<string>>()

export function markAnswerBehindTurn(deps: PelagoSupervisorDeps, sessionId: string): void {
  const sessions = sessionsByHost.get(deps) ?? new Set<string>()
  sessions.add(sessionId)
  sessionsByHost.set(deps, sessions)
}

/** True once: for the end of the turn the answer had to wait for. */
export function takeAnswerBehindTurn(deps: PelagoSupervisorDeps, sessionId: string): boolean {
  return sessionsByHost.get(deps)?.delete(sessionId) ?? false
}
