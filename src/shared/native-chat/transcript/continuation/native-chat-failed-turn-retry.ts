// Derive the latest failed turn's retry target from journal rows so folded provider error cards can execute a real retry.
import { isRootAgentJournalItem } from '../../../agent-session/journal/agent-session-journal-producer'
import type { AgentJournalRenderItem } from '../../../agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentJournalCardSubmission } from '../../../agent-session/requests/agent-session-queued-submission'
import { findInNativeChatTurn, latestNativeChatTurnSinceRequest } from './native-chat-orca-stop-cut'
import { nativeChatUsageLimitOfRow } from './native-chat-usage-limit-cut'

export const NATIVE_CHAT_FAILED_TURN_RETRY_FALLBACK_MESSAGE =
  'Continue where you left off and retry the previous request.'

export type NativeChatFailedTurnRetryAttachment = {
  path: string
}

export type NativeChatFailedTurnRetry = {
  turnItemId: string
  errorItemId: string
  promptText: string
  attachments: readonly NativeChatFailedTurnRetryAttachment[]
}

function extractUserPromptFromItem(item: AgentJournalRenderItem): {
  promptText: string
  attachments: NativeChatFailedTurnRetryAttachment[]
} {
  if (item.body.kind !== 'message' || item.body.role !== 'user') {
    return { promptText: '', attachments: [] }
  }
  const texts: string[] = []
  const attachments: NativeChatFailedTurnRetryAttachment[] = []
  for (const block of item.body.blocks) {
    if (block.type === 'text' && block.text.trim()) {
      texts.push(block.text.trim())
    } else if (block.type === 'image-ref' && block.path) {
      attachments.push({ path: block.path })
    }
  }
  return { promptText: texts.join('\n\n'), attachments }
}

/**
 * Returns the latest failed turn's error status item ID and original user prompt when nothing has
 * been sent since and the failure is not a usage-limit cut (which uses its own continuation dock).
 */
export function latestNativeChatFailedTurnRetry(
  items: readonly AgentJournalRenderItem[],
  submissions: readonly AgentJournalCardSubmission[]
): NativeChatFailedTurnRetry | null {
  const latest = latestNativeChatTurnSinceRequest(items, submissions)
  if (!latest || latest.verdict !== 'failure') {
    return null
  }
  const turnItemId = latest.turnItem.itemId
  if (findInNativeChatTurn(items, turnItemId, nativeChatUsageLimitOfRow) !== null) {
    return null
  }
  let errorItemId: string | null = null
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]!
    if (
      isRootAgentJournalItem(item) &&
      item.turnScope?.kind === 'turn' &&
      item.turnScope.turnItemId === turnItemId &&
      item.body.kind === 'status' &&
      item.body.tone === 'error'
    ) {
      errorItemId = item.itemId
      break
    }
  }
  if (!errorItemId) {
    return null
  }

  const turn = readAgentJournalTurn(latest.turnItem.body)
  let userItem: AgentJournalRenderItem | undefined
  if (turn?.userItemId) {
    userItem = items.find(
      (item) =>
        isRootAgentJournalItem(item) &&
        item.itemId === turn.userItemId &&
        item.body.kind === 'message' &&
        item.body.role === 'user'
    )
  }
  if (!userItem) {
    const turnIdx = items.lastIndexOf(latest.turnItem)
    for (let i = (turnIdx !== -1 ? turnIdx : items.length) - 1; i >= 0; i -= 1) {
      const candidate = items[i]!
      if (
        isRootAgentJournalItem(candidate) &&
        candidate.body.kind === 'message' &&
        candidate.body.role === 'user' &&
        candidate.turnScope?.kind !== 'turn'
      ) {
        userItem = candidate
        break
      }
    }
  }

  const extracted = userItem
    ? extractUserPromptFromItem(userItem)
    : { promptText: '', attachments: [] }
  const promptText =
    extracted.promptText ||
    (extracted.attachments.length > 0 ? '' : NATIVE_CHAT_FAILED_TURN_RETRY_FALLBACK_MESSAGE)

  return {
    turnItemId,
    errorItemId,
    promptText,
    attachments: extracted.attachments
  }
}
