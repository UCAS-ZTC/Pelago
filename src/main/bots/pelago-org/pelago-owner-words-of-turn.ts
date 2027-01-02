// What the owner said in the turn a chat is in now, word for word, or null when the turn is not the owner's.
import { turnActsForOwner } from '../bot-request-asker'
import { isRootTurnRecord, turnMessages } from '../bot-turn-messages'
import { requireStructuredHost } from '../bot-chat-session'
import type { AgentJournalMessageItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readBotTurn } from '../../runtime/rpc/methods/orchestration/messaging/bot-recipient'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

/** `id` is the same for everything done in one turn. */
export type OwnerWords = { id: string; words: string }

/** Written by a person, not by Pelago, an automation or a colleague. */
export const saidByPerson = (
  body: Pick<AgentJournalMessageItem, 'memorySource' | 'automationRun' | 'from' | 'origin'>
): boolean =>
  !body.memorySource &&
  !body.automationRun &&
  !body.from &&
  (body.origin === undefined || body.origin === 'connector')

export async function ownerWordsOfTurn(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<OwnerWords | null> {
  const { turn } = await readBotTurn(runtime, runtime.getOrchestrationDb(), sessionId)
  if (!turnActsForOwner(turn) || turn.automationRun || turn.readBack || turn.actingOnRequestId !== null) {
    return null
  }
  const reads = await (await requireStructuredHost(runtime)).journalReads(sessionId)
  const { snapshot } = await reads.operationWindow({ latestTurns: 1, turnShape: true })
  const newest = snapshot.items.findLast(isRootTurnRecord)
  const [messages = []] = newest ? turnMessages(snapshot.items, snapshot.submissions, [newest]) : []
  // All of them: what the owner adds while the employee is at work comes into the same turn.
  const words = messages.flatMap(({ body }) =>
    body.kind === 'message' && saidByPerson(body)
      ? body.blocks.flatMap((block) => (block.type === 'text' ? [block.text.trim()] : []))
      : []
  )
  const all = words.filter(Boolean).join('\n\n')
  return all && messages[0] ? { id: `${sessionId}:${messages[0].itemId}`, words: all } : null
}
