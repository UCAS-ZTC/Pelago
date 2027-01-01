// Which turns of a chat began by themselves. In a chat an employee shares with its owner only those may be stopped,
// and only what was handed out in them.
import type { AgentJournalItemBody } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import { observeStructuredSend } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-send-observation'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'

/** `endedAt` is null while the turn runs. */
export type OwnTurn = { startedAt: number; endedAt: number | null }

/** The turns these messages opened, and which of them still wait in the queue. A turn that also answered somebody else
 *  is nobody's own and is left out. */
export async function readTurnsOfMessages(
  host: StructuredAgentSessionHost,
  sessionId: string,
  messageIds: readonly string[]
): Promise<{ turns: OwnTurn[]; queued: string[] }> {
  const turns: OwnTurn[] = []
  const queued: string[] = []
  for (const clientMessageId of messageIds) {
    const { card, journal } = await observeStructuredSend(
      host,
      { sessionId, clientMessageId },
      { withoutToolOutput: true }
    )
    if (card?.state === 'waiting') {
      queued.push(clientMessageId)
      continue
    }
    const sent =
      journal.submissions.find((entry) => entry.clientMessageId === clientMessageId) ??
      journal.submissions.findLast((entry) => entry.queuedMessageId === clientMessageId)
    const placed =
      sent && structuredAgentSessionSendTurn(journal, { clientMessageId, fingerprint: sent.payloadFingerprint })
    if (placed?.kind === 'turn') {
      const { state, startedAt, requestedAt, completedAt } = placed.turn
      const began = startedAt ?? requestedAt ?? sent!.submittedAt
      turns.push({ startedAt: began, endedAt: state === 'running' ? null : (completedAt ?? began) })
    }
  }
  return { turns, queued }
}

/** A run's prompt, an event, a colleague's mail or one of Pelago's own notices; a card's answer is a person's. */
const beganByItself = (body: Extract<AgentJournalItemBody, { kind: 'message' }>): boolean =>
  body.automationRun !== undefined ||
  body.from !== undefined ||
  (!body.asker && (body.memorySource !== undefined || body.origin === 'connector'))

/** When somebody first spoke in the chat since then; Infinity when nobody did. */
export async function firstWordsOfAPerson(
  host: StructuredAgentSessionHost,
  sessionId: string,
  since: number
): Promise<number> {
  const reads = await host.journalReads(sessionId)
  const { snapshot } = await reads.operationWindow({ observedSince: since, withoutToolOutput: true })
  const first = snapshot.items.find(
    ({ body, observedAt }) =>
      observedAt >= since && body.kind === 'message' && body.role === 'user' && !beganByItself(body)
  )
  return first?.observedAt ?? Infinity
}
