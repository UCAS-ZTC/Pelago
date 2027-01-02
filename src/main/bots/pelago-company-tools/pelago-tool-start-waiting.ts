import { BoundedMap } from '../../../shared/collections/bounded-map'

/** The tools each chat waits for, until the message about them stands in it. */
const waiting = new Map<string, Set<string>>()
/** When a chat was last told that a tool is there. */
const toldReadyAt = new BoundedMap<string, number>({ maxEntries: 500 })

const keyOf = (sessionId: string, toolId: string): string => `${sessionId}\0${toolId}`

/** Whether the work of this chat goes on once a tool is there: the end of its turn is then no result. */
export const isWaitingForToolStart = (sessionId: string): boolean => waiting.has(sessionId)

/** False when the chat waits for this tool already, or was told since `since` that it is there. */
export function waitForToolStart(sessionId: string, toolId: string, since: number): boolean {
  const tools = waiting.get(sessionId) ?? new Set<string>()
  if (tools.has(toolId) || (toldReadyAt.get(keyOf(sessionId, toolId)) ?? 0) >= since) {
    return false
  }
  waiting.set(sessionId, tools.add(toolId))
  return true
}

export function endWaitForToolStart(sessionId: string, toolId: string, isToldReady: boolean): void {
  if (isToldReady) {
    toldReadyAt.set(keyOf(sessionId, toolId), Date.now())
  }
  const tools = waiting.get(sessionId)
  tools?.delete(toolId)
  if (tools?.size === 0) {
    waiting.delete(sessionId)
  }
}
