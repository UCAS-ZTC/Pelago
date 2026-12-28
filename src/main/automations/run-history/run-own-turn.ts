// The one chat turn that answered a run's prompt: turns before and after it in the same chat are not the run's.
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { automationRunOperationId } from '../launch/automation-run-operation'
import { readAutomationRunReceipt } from '../launch/automation-run-receipt'

export type AutomationRunOwnTurn =
  | { kind: 'own'; turnId: string; startedAt: number | null; completedAt: number | null }
  /** Another message was answered in it too, so nothing in it is the run's alone. */
  | { kind: 'shared' }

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
  const reads = await host.journalReads(sessionId)
  const { snapshot } = await reads.operationWindow({
    operationIds: [messageId],
    withoutToolOutput: true
  })
  // The run finished with this send, so whatever body it carried in the end is the run's.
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
    kind: 'own',
    turnId,
    startedAt: startedAt ?? requestedAt ?? null,
    completedAt: completedAt ?? null
  }
}
