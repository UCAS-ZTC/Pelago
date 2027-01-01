// What the next model is sent by itself after a turn ran out of quota, judged from the turn.
import {
  agentJournalSubmissionKey,
  parseAgentJournalItemKey
} from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalTypedBy } from '../../../shared/agent-session/journal/agent-journal-typed-by'
import type {
  AgentJournalMessageItem,
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  APPROVAL_REQUEST_SOURCE,
  DELEGATION_DISPATCH_SOURCE,
  DELEGATION_UPDATE_SOURCE
} from '../../../shared/ztc-bots/pelago-work-notice'
import { DUTY_CALL_SOURCE } from '../../../shared/ztc-events/pelago-duty-message'
import { isSubagentProducerLinkage } from '../../native-chat/agent-session-wire/journal-ingress/pelago-assistant-message-attribution'
import { isFailoverRetryMessageId } from './pelago-failover-retry-id'

const MAX_AUTO_RETRY_PROMPT_CHARS = 32_000

export type FailoverAutoRetryContext = {
  promptText: string
  sourceKey: string
  /** It stays the owner's own message: a file they named in it is open to the next model as it was to the first. */
  typedBy?: AgentJournalTypedBy
  /** One of Pelago's own messages about work; it is sent as that again, never as the owner's. */
  memorySource?: string
}

/** Work Pelago hands an employee. With outside words in it the source is a different one, so that is never repeated. */
const WORK_SOURCES: ReadonlySet<string | undefined> = new Set([
  DELEGATION_DISPATCH_SOURCE,
  DELEGATION_UPDATE_SOURCE,
  APPROVAL_REQUEST_SOURCE,
  DUTY_CALL_SOURCE
])

/** Work half done goes on in the same chat. Begun again in a new one, it met the same used-up quota, failed, and the
 *  manager took the employee's program for broken and changed it. */
const GO_ON =
  '[Pelago] The model at work here has used up its quota, and another one goes on with it: you. What was done so far stands above and in the files. Look at it, then go on from there, and do nothing twice that cannot be undone.'

function hasNonEmptyMessageText(body: AgentJournalMessageItem): boolean {
  return body.blocks.some(
    (block) => 'text' in block && typeof block.text === 'string' && block.text.trim().length > 0
  )
}

/** True only when `turnItemId` is the newest turn row present in `allItems`. */
export function isLatestJournalTurn(
  allItems: readonly AgentJournalRenderItem[],
  turnItemId: string
): boolean {
  const target = allItems.find((item) => item.itemId === turnItemId)
  if (!target) {
    return false
  }
  for (const item of allItems) {
    if (
      item.itemId !== turnItemId &&
      readAgentJournalTurn(item.body) !== null &&
      item.sequence > target.sequence
    ) {
      return false
    }
  }
  return true
}

function isOwnersOrWork(msg: AgentJournalMessageItem): boolean {
  if (
    msg.from ||
    msg.origin !== undefined ||
    msg.command ||
    msg.sentAs ||
    (msg.skills && msg.skills.length > 0) ||
    msg.asker ||
    (msg.carriedAskers && msg.carriedAskers.length > 0) ||
    (msg.carriedCards && msg.carriedCards.length > 0) ||
    (msg.memorySource && !WORK_SOURCES.has(msg.memorySource)) ||
    msg.automationRun ||
    msg.triggeredBy ||
    msg.connectorDelivery ||
    msg.connectorClaim ||
    msg.connectorConversation ||
    msg.tookOver ||
    msg.itemOwner
  ) {
    return false
  }
  if (msg.typedBy && msg.typedBy.by !== 'host') {
    return false
  }
  return true
}

function isAlreadyAutoRetriedTurn(
  turnItemId: string,
  openerItemId: string,
  submissions: readonly AgentJournalSubmission[]
): boolean {
  const parsed = parseAgentJournalItemKey(openerItemId)
  if (
    parsed &&
    parsed.provider === 'orca' &&
    isFailoverRetryMessageId(parsed.clientMessageId)
  ) {
    return true
  }
  for (const sub of submissions) {
    if (!isFailoverRetryMessageId(sub.clientMessageId)) {
      continue
    }
    if (
      sub.answeredInTurn?.turnItemId === turnItemId ||
      agentJournalSubmissionKey(sub.clientMessageId) === openerItemId ||
      sub.providerItemId === openerItemId
    ) {
      return true
    }
  }
  return false
}

/** Whether the turn called a tool, changed a file, asked or said something. */
function hasDoneSomething(turnItems: readonly AgentJournalRenderItem[]): boolean {
  return turnItems.some(
    (item) =>
      item.body.kind === 'tool-call' ||
      item.body.kind === 'diff' ||
      item.body.kind === 'approval' ||
      item.body.kind === 'question' ||
      (item.body.kind === 'message' &&
        item.body.role === 'assistant' &&
        !isSubagentProducerLinkage(item) &&
        hasNonEmptyMessageText(item.body))
  )
}

/**
 * What the next model is sent by itself. The message itself ONLY when the failed turn had:
 * - ZERO tool calls / diffs / approvals / questions (no side effects),
 * - ZERO non-empty assistant output,
 * - NOT itself an auto-retry submission,
 * - A single plain-text message of the host owner, or of Pelago about work (no external/connector/automation provenance).
 * Work about which the turn had done something already goes on from there; an owner's own request never does.
 */
export function extractSafeFailoverRetryContext(input: {
  turnItemId: string
  turnItems: readonly AgentJournalRenderItem[]
  openerMessages: readonly AgentJournalRenderItem[]
  submissions: readonly AgentJournalSubmission[]
  allItems?: readonly AgentJournalRenderItem[]
}): FailoverAutoRetryContext | null {
  if (input.allItems && !isLatestJournalTurn(input.allItems, input.turnItemId)) {
    return null
  }
  const userOpeners = input.openerMessages.filter(
    (item): item is AgentJournalRenderItem & { body: AgentJournalMessageItem } =>
      item.body.kind === 'message' && item.body.role === 'user' && !isSubagentProducerLinkage(item)
  )
  const [opener] = userOpeners
  if (
    !opener ||
    isAlreadyAutoRetriedTurn(input.turnItemId, opener.itemId, input.submissions) ||
    !userOpeners.every(({ body }) => isOwnersOrWork(body))
  ) {
    return null
  }
  if (userOpeners.length > 1 || hasDoneSomething(input.turnItems)) {
    return userOpeners.every(({ body }) => body.memorySource)
      ? { promptText: GO_ON, sourceKey: input.turnItemId, memorySource: DELEGATION_UPDATE_SOURCE }
      : null
  }
  if (opener.body.blocks.length === 0 || !opener.body.blocks.every((b) => b.type === 'text')) {
    return null
  }
  const promptText = opener.body.blocks
    .map((block) => (block.type === 'text' ? block.text : ''))
    .join('\n')
    .trim()
  if (!promptText || promptText.length > MAX_AUTO_RETRY_PROMPT_CHARS) {
    return null
  }
  const { typedBy, memorySource } = opener.body
  return {
    promptText,
    sourceKey: input.turnItemId,
    ...(typedBy ? { typedBy } : {}),
    ...(memorySource ? { memorySource } : {})
  }
}
