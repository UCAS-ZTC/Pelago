// When a message for a running turn stays in the queue although the turn could be steered. On every engine it waits while
// a request of the turn waits for a yes or no: the engine cannot read it before, and in the queue it is shown as queued
// and outlives the app. Antigravity refuses it besides, also while only Pelago itself looks at the request.
import {
  hasPendingExecutionApprovalForSession,
  onExecutionApprovalPendingChanged
} from '../../../bots/pelago-org/pelago-exec-approval-registry'
import type { StructuredAgentSessionAdapter } from '../providers/structured-agent-session-adapter'

type HoldingAdapter = Pick<StructuredAgentSessionAdapter, 'inputHeld'>

export type StructuredInputWaits = { inputHeld?: true; turnWaitsForYes?: true }

export function structuredInputWaits(adapter: HoldingAdapter, sessionId: string): StructuredInputWaits {
  return {
    ...(adapter.inputHeld?.(sessionId) ? { inputHeld: true } : {}),
    ...(hasPendingExecutionApprovalForSession(sessionId) ? { turnWaitsForYes: true } : {})
  }
}

export const structuredTurnHoldsInput = (adapter: HoldingAdapter, sessionId: string): boolean =>
  adapter.inputHeld?.(sessionId) === true || hasPendingExecutionApprovalForSession(sessionId)

/** Wakes the queue of a chat once its last open request is decided; asked for as often as a message waits for that. */
export function createStructuredYesWatch(wake: (sessionId: string) => void) {
  const watched = new Set<string>()
  return (sessionId: string): void => {
    if (watched.has(sessionId)) {
      return
    }
    watched.add(sessionId)
    const stop = onExecutionApprovalPendingChanged(sessionId, (isPending) => {
      if (!isPending) {
        stop()
        watched.delete(sessionId)
        wake(sessionId)
      }
    })
  }
}
