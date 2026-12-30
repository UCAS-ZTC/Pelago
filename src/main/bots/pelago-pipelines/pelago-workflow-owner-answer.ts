// Whether the owner answered a waiting plan in this chat, read from the chat's journal and not from what the
// employee says. The running turn must have been opened by a message the owner sent after the plan was shown.
// See postmortem 20261228-turn-trust-read-from-previous-turn: only a turn that runs may be read as "this turn".
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isRunningAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { structuredAgentTurnAnchors } from '../../../shared/native-chat/transcript/turns/native-chat-turn-membership'
import type { JournalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { botTurnFor } from '../bot-turn-for'
import { isRootTurnRecord, isRootUserMessage } from '../bot-turn-messages'
import { personSendsOf, typedInOrcaByPerson } from '../bot-typed-in-orca'
import { isPlainYes, type PlainYesTo } from './pelago-owner-plain-yes'
import { workflowDraftRowId } from './pelago-workflow-chat-rows'

export type OwnerAnswer = { text: string }
type AnswerReads = Pick<JournalSqlReads, 'operationWindow' | 'item' | 'queue'>

const textOf = (item: AgentJournalRenderItem): string =>
  item.body.kind === 'message'
    ? item.body.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
    : ''

/** Where the chat stood when a person sent this message; null when no person did. A message that waited in
 *  the queue counts from when it was written, not from when the employee got it. */
async function sentByPersonAt(
  reads: AnswerReads,
  message: AgentJournalRenderItem,
  submissions: readonly AgentJournalSubmission[]
): Promise<number | null> {
  const sent = submissions.find(
    (entry) =>
      entry.providerItemId === message.itemId ||
      agentJournalSubmissionKey(entry.clientMessageId) === message.itemId
  )
  if (!sent) {
    return null
  }
  if (sent.queuedMessageId === undefined) {
    return typedInOrcaByPerson(message, personSendsOf(submissions))
      ? Math.min(sent.submittedSequence ?? message.sequence, message.sequence)
      : null
  }
  const read = await reads.queue({ kind: 'get', messageId: sent.queuedMessageId, facts: { reopenFloor: null } })
  const card = read.kind === 'get' ? read.card : null
  const isPersons =
    card?.unattended !== true &&
    card?.body.from === undefined &&
    typedInOrcaByPerson(message, () => true)
  return isPersons ? (card?.queuedAt?.sequence ?? null) : null
}

/** The owner's message that opened the running turn, when it came after this revision was shown here. */
export async function ownerAnswerIn(
  reads: AnswerReads,
  plan: { pipelineId: string; revision: number }
): Promise<OwnerAnswer | null> {
  const [{ snapshot }, shown] = await Promise.all([
    reads.operationWindow({ latestTurns: 1, turnShape: true }),
    reads.item(agentJournalSubmissionKey(workflowDraftRowId(plan.pipelineId, plan.revision)))
  ])
  const turn = snapshot.items.findLast(isRootTurnRecord)
  // The turn before an ended one says nothing about who is asking now.
  if (!shown || !turn || !isRunningAgentJournalTurn(turn.body)) {
    return null
  }
  const openerId = structuredAgentTurnAnchors(snapshot.items, snapshot.submissions).get(turn.itemId)
  const opener = snapshot.items.find((item) => item.itemId === openerId)
  if (!opener || !isRootUserMessage(opener)) {
    return null
  }
  const sentAt = await sentByPersonAt(reads, opener, snapshot.submissions)
  return sentAt !== null && sentAt > shown.sequence ? { text: textOf(opener) } : null
}

export async function readOwnerAnswer(
  runtime: OrcaRuntimeService,
  sessionId: string,
  plan: { pipelineId: string; revision: number }
): Promise<OwnerAnswer | null> {
  try {
    if ((await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId })) !== 'owner') {
      return null
    }
    const host = await requireStructuredHost(runtime)
    return await ownerAnswerIn(await host.journalReads(sessionId), plan)
  } catch (error) {
    console.warn('[pelago-pipelines] could not read whether the owner answered a plan', error)
    return null
  }
}

/** A plain yes, or a plain "try it": needed before an employee may pass one on for a plan that lets tools
 *  change things. Anything less clear goes to the button. */
export function isPlainAnswer({ text }: OwnerAnswer, to: PlainYesTo): boolean {
  return isPlainYes(text, to)
}
