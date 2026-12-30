// Notification observation and error-row builders for Codex empty-answer tracking.
import {
  hasVisibleAnswerText,
  isNonTextResultToolCall
} from '../../../../shared/agent-session/lifecycle/empty-answer-guard'
import { agentJournalItemKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { JournalLifecycleIdentityMutationInput } from '../../../native-chat/agent-session-journal/writing/journal-lifecycle-mutation'
import { readRecord, readString, readTextContent } from '../../app-server/codex-item-field-readers'
import { readCodexTurnId } from '../../app-server/codex-structured-thread-facts'
import { codexReasoningText } from '../items/codex-item-result-readers'
import { codexMessageBlocks } from '../items/codex-structured-item-translation'
import { readCodexThreadItem } from '../items/codex-thread-item-identity'
import { codexTurnLifecycleIdentity } from './codex-structured-journal-translation-turns'

export type CodexEmptyAnswerObservedState = {
  threadId: string
  activeProviderTurnId: string | null
  hasVisibleTextAfterLastTool: boolean
  hasReasoning: boolean
  endedWithNonTextResult: boolean
  sawCompaction: boolean
  hasFailure: boolean
  seenItems: Set<string>
  nonTextItems: Map<string, boolean>
}

const TOOL_ITEM_TYPES: ReadonlySet<string> = new Set([
  'commandExecution',
  'fileChange',
  'mcpToolCall',
  'dynamicToolCall',
  'webSearch',
  'collabAgentToolCall'
])

function readCommandText(item: Record<string, unknown>): string | undefined {
  if (typeof item.command === 'string') {
    return item.command
  }
  if (Array.isArray(item.command)) {
    const joined = item.command.filter((part): part is string => typeof part === 'string').join(' ')
    return joined.length > 0 ? joined : undefined
  }
  return undefined
}

export function buildCodexEmptyAnswerErrorRow(
  sessionId: string,
  threadId: string,
  journalTurnId: string,
  errorText: string
): JournalLifecycleIdentityMutationInput {
  return {
    kind: 'item',
    identity: {
      provider: 'orca',
      clientMessageId: `empty-answer-failure:codex:${JSON.stringify([threadId, journalTurnId])}`
    },
    body: { kind: 'status', tone: 'error', text: errorText },
    turnScope: {
      kind: 'turn',
      turnItemId: agentJournalItemKey(codexTurnLifecycleIdentity(sessionId, journalTurnId))
    }
  }
}

export function observeCodexEmptyAnswerNotification(
  state: CodexEmptyAnswerObservedState,
  primaryThreadId: string | null,
  threadId: string,
  method: string,
  params: unknown
): void {
  if (threadId !== primaryThreadId || state.threadId !== threadId) {
    return
  }
  const turnId = readCodexTurnId(params)
  if (turnId && state.activeProviderTurnId && turnId !== state.activeProviderTurnId) {
    return
  }
  if (method === 'item/agentMessage/delta') {
    if (hasVisibleAnswerText(readString(readRecord(params), 'delta'))) {
      state.hasVisibleTextAfterLastTool = true
    }
    return
  }
  if (method === 'item/reasoning/textDelta' || method === 'item/reasoning/summaryTextDelta') {
    if (hasVisibleAnswerText(readString(readRecord(params), 'delta'))) {
      state.hasReasoning = true
    }
    return
  }
  if (method === 'thread/compacted') {
    state.sawCompaction = true
    return
  }
  if (method === 'error') {
    if (readRecord(params).willRetry !== true) {
      state.hasFailure = true
    }
    return
  }
  if (method !== 'item/started' && method !== 'item/completed') {
    return
  }
  const item = readCodexThreadItem(readRecord(params).item)
  if (!item || item.type === 'userMessage') {
    return
  }
  if (item.type === 'contextCompaction') {
    state.sawCompaction = true
    return
  }
  if (item.type === 'reasoning') {
    if (hasVisibleAnswerText(codexReasoningText(item))) {
      state.hasReasoning = true
    }
    return
  }
  if (item.type === 'agentMessage') {
    if (item.delivery === 'async' && Array.isArray(item.questions)) {
      state.endedWithNonTextResult = true
    }
    for (const block of codexMessageBlocks(item)) {
      if (block.type === 'image-ref') {
        state.endedWithNonTextResult = true
      } else if (block.type === 'text' && hasVisibleAnswerText(block.text)) {
        state.hasVisibleTextAfterLastTool = true
      }
    }
    return
  }
  if (item.type === 'plan') {
    if (hasVisibleAnswerText(readTextContent(item, 'text'))) {
      state.hasVisibleTextAfterLastTool = true
    }
    return
  }
  if (item.type === 'imageGeneration') {
    state.endedWithNonTextResult = true
    return
  }
  if (!TOOL_ITEM_TYPES.has(item.type)) {
    return
  }
  const toolName =
    item.type === 'commandExecution' ? 'shell' : (readString(item, 'tool') ?? item.type)
  const commandText = item.type === 'commandExecution' ? readCommandText(item) : undefined
  const declined = readString(item, 'status') === 'declined'
  const isNonText = declined || isNonTextResultToolCall(toolName, commandText)
  if (!state.seenItems.has(item.id)) {
    state.seenItems.add(item.id)
    state.hasVisibleTextAfterLastTool = false
    state.endedWithNonTextResult = isNonText
    state.nonTextItems.set(item.id, isNonText)
  } else if (isNonText && !state.nonTextItems.get(item.id)) {
    state.nonTextItems.set(item.id, true)
    state.endedWithNonTextResult = true
  }
}
