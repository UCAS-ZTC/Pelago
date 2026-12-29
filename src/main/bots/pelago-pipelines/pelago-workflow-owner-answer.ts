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

// ok, yes, good, fine, agree, confirm, switch on, go ahead, no problem, just do that
const YES_ZH =
  /\u53ef\u4ee5|\u597d|\u884c|\u540c\u610f|\u786e\u8ba4|\u78ba\u8a8d|\u542f\u7528|\u555f\u7528|\u6ca1\u95ee\u9898|\u6c92\u554f\u984c|\u5c31\u8fd9\u6837|\u5c31\u9019\u6a23|\u5bf9\u7684|\u5c0d\u7684|\u6279\u51c6|\u901a\u8fc7|\u901a\u904e|\u5f00\u59cb\u5427|\u958b\u59cb\u5427/
const YES_EN =
  /\b(?:ok|okay|yes|yep|yeah|sure|fine|good|agreed?|confirm(?:ed)?|approved?|go ahead|do it|enable|switch it on|looks good|lgtm)\b/i
// not, don't, no need, forget it, change, instead, how much, why, whether, or a question mark
const NOT_YET_ZH =
  /\u4e0d|\u522b|\u5225|\u5148\u7b49|\u7b97\u4e86|\u53d6\u6d88|\u6539\u6210|\u6539\u4e00|\u6539\u4e0b|\u6362\u6210|\u63db\u6210|\u591a\u5c11|\u4e3a\u4ec0\u4e48|\u70ba\u4ec0\u9ebc|\u662f\u5426|\u5417|\u55ce|\uff1f|\?/
const NOT_YET_EN = /\b(?:not|no|don'?t|do not|never|wait|cancel|change|instead|why|how|what|unless)\b/i

// try, run once
const TRY_IT = /\u8bd5|\u8a66|\u8dd1\u4e00|\b(?:try|trial|test|run it)\b/i

// switch on, confirm, start using
const SWITCH_ON = /\u542f\u7528|\u555f\u7528|\u786e\u8ba4|\u78ba\u8a8d|\u5f00\u542f|\u958b\u555f|\b(?:enable|confirm|switch it on|turn it on)\b/i
// first
const FIRST = /\u5148|\bfirst\b/i

function switchesOnBeforeTrying(text: string): boolean {
  const on = text.search(SWITCH_ON)
  return on !== -1 && on < text.search(TRY_IT) && !FIRST.test(text)
}

/** A plain yes, or a plain "try it": needed before an employee may pass one on for a plan that lets tools
 *  change things. Anything less clear goes to the button. */
export function isPlainAnswer({ text }: OwnerAnswer, to: 'confirm' | 'trial'): boolean {
  const said = YES_ZH.test(text) || YES_EN.test(text) || (to === 'trial' && TRY_IT.test(text))
  // "Try it first" is a yes to the trial only; "switch it on and run it once" is a yes to the plan.
  const onlyTrial = to === 'confirm' && TRY_IT.test(text) && !switchesOnBeforeTrying(text)
  return said && !onlyTrial && !NOT_YET_ZH.test(text) && !NOT_YET_EN.test(text)
}
