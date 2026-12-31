// The chat turn(s) that answered a run's prompt, approval continuations, and outcome follow-up:
// unrelated turns before and after them in the same chat are never attributed to this run.
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { automationRunOperationId } from '../launch/automation-run-operation'
import { readAutomationRunReceipt } from '../launch/automation-run-receipt'
import { getAutomationRunContinuationMessages } from './automation-run-watch-state'

export type AutomationRunTurnSlice = {
  turnId: string
  startedAt: number | null
  completedAt: number | null
}

export type AutomationRunOwnTurn =
  | ({
      kind: 'own'
      /** Extra turns owned by the same run (approval continuation turns and outcome-followup turn). */
      additionalTurns?: AutomationRunTurnSlice[]
    } & AutomationRunTurnSlice)
  /** Another message was answered in it too, so nothing in it is the run's alone. */
  | { kind: 'shared' }

function resolveTurnForMessage(
  snapshot: Parameters<typeof structuredAgentSessionSendTurn>[0],
  messageId: string
): { kind: 'turn'; slice: AutomationRunTurnSlice } | { kind: 'shared' } | null {
  const sent =
    snapshot.submissions.find((entry) => entry.clientMessageId === messageId) ??
    snapshot.submissions.findLast((entry) => entry.queuedMessageId === messageId)
  if (!sent) {
    return null
  }
  const placed = structuredAgentSessionSendTurn(snapshot, {
    clientMessageId: messageId,
    fingerprint: sent.payloadFingerprint
  })
  if (placed.kind === 'shared') {
    return { kind: 'shared' }
  }
  if (placed.kind !== 'turn') {
    return null
  }
  const { turnId, startedAt, requestedAt, completedAt } = placed.turn
  return {
    kind: 'turn',
    slice: {
      turnId,
      startedAt: startedAt ?? requestedAt ?? null,
      completedAt: completedAt ?? null
    }
  }
}

/** `sentByRun`: the run sent its prompt itself, under its run-derived message id. */
export async function readAutomationRunOwnTurn(
  run: AutomationRun,
  sentByRun: boolean
): Promise<AutomationRunOwnTurn | null> {
  const host = getStructuredAgentSessionHost()
  const sessionId = run.chatSessionId
  if (!host || !sessionId) {
    return null
  }
  const receipt = sentByRun ? null : readAutomationRunReceipt(host.deps.store, run)
  const messageId = sentByRun
    ? automationRunOperationId(run, 'run-message')
    : receipt?.kind === 'chat' && receipt.sessionId === sessionId
      ? receipt.messageId
      : null
  if (!messageId) {
    return null
  }
  const extraMessageIds = [
    ...getAutomationRunContinuationMessages(run.id),
    automationRunOperationId(run, 'outcome-followup')
  ].filter((id, index, list) => id !== messageId && list.indexOf(id) === index)
  const reads = await host.journalReads(sessionId)
  const { snapshot } = await reads.operationWindow({
    operationIds: [messageId, ...extraMessageIds],
    withoutToolOutput: true
  })
  // The run finished with this send, so whatever body it carried in the end is the run's.
  const primary = resolveTurnForMessage(snapshot, messageId)
  if (!primary) {
    return null
  }
  if (primary.kind === 'shared') {
    return { kind: 'shared' }
  }
  const seenTurnIds = new Set<string>([primary.slice.turnId])
  const additionalTurns: AutomationRunTurnSlice[] = []
  for (const extraId of extraMessageIds) {
    const extra = resolveTurnForMessage(snapshot, extraId)
    if (extra?.kind === 'turn' && !seenTurnIds.has(extra.slice.turnId)) {
      seenTurnIds.add(extra.slice.turnId)
      additionalTurns.push(extra.slice)
    }
  }
  return {
    kind: 'own',
    ...primary.slice,
    ...(additionalTurns.length > 0 ? { additionalTurns } : {})
  }
}
