// Tracks per-turn visible assistant text, reasoning, and non-text deliverables for ACP sessions
// so empty normal completions trigger at most one internal continuation (when enabled by dialect)
// and otherwise fail visibly instead of recording success.
import {
  evaluateEmptyAnswer,
  hasVisibleAnswerText,
  isNonTextResultToolCall,
  type EmptyAnswerDecision
} from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type {
  ContentBlock,
  PromptResponse,
  ToolCallUpdate
} from '../generated/acp-protocol.generated'
import type { AcpSessionEvent } from '../protocol/acp-session-events'
import { acpToolImagePaths } from '../timeline/acp-tool-images'

const INTERNAL_SLASH_COMMAND_RE = /^\/(?:compact|clear|help|pipeline|model|status)(?:\s|$)/i

function readCommandText(rawInput: unknown): string | undefined {
  if (!rawInput || typeof rawInput !== 'object') {
    return undefined
  }
  const rec = rawInput as Record<string, unknown>
  for (const key of ['command', 'CommandLine', 'command_line', 'commandLine']) {
    const val = rec[key]
    if (typeof val === 'string' && val.trim().length > 0) {
      return val
    }
  }
  return undefined
}

function isInternalSlashPrompt(prompt: readonly ContentBlock[]): boolean {
  if (prompt.length === 0) {
    return false
  }
  const text = prompt
    .filter((block): block is Extract<ContentBlock, { type: 'text' }> => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim()
  return INTERNAL_SLASH_COMMAND_RE.test(text)
}

export type AcpEmptyAnswerEvaluateInput = {
  clientMessageId: string
  result: PromptResponse
  hasFailure: boolean
  hasPendingPrompt: boolean
  hasLiveBackgroundWork: boolean
  stoppedOrInterrupted: boolean
  isInternalCommand: boolean
  adopted: boolean
}

export type AcpEmptyAnswerController = {
  beginTurn: (clientMessageId: string, prompt?: readonly ContentBlock[]) => void
  clearTurn: () => void
  noteRefusalContinuation: () => void
  evaluate: (input: AcpEmptyAnswerEvaluateInput) => EmptyAnswerDecision
}

export type AcpEmptyAnswerGuard = AcpEmptyAnswerController & {
  observeEvent: (event: AcpSessionEvent, isHistory?: boolean) => void
  noteQuestionPrompt: () => void
  noteApprovalDenied: () => void
}

export function createAcpEmptyAnswerGuard(input: {
  dialect: AcpDialect
  silentWake: boolean
}): AcpEmptyAnswerGuard {
  let activeClientMessageId: string | null = null
  let retriesUsed = 0
  let refusalContinuationUsed = false
  let hasVisibleTextAfterLastTool = false
  let hasReasoning = false
  let endedWithNonTextResult = false
  let sawCompaction = false
  let slashCommandPrompt = false
  const seenToolCalls = new Set<string>()
  const nonTextToolCalls = new Map<string, boolean>()

  const resetTurn = (): void => {
    retriesUsed = 0
    refusalContinuationUsed = false
    hasVisibleTextAfterLastTool = false
    hasReasoning = false
    endedWithNonTextResult = false
    sawCompaction = false
    slashCommandPrompt = false
    seenToolCalls.clear()
    nonTextToolCalls.clear()
  }

  const normalize = (update: ToolCallUpdate): ToolCallUpdate =>
    input.dialect.normalizeToolUpdate ? input.dialect.normalizeToolUpdate(update) : update

  return {
    beginTurn: (clientMessageId, prompt) => {
      activeClientMessageId = clientMessageId
      resetTurn()
      slashCommandPrompt = prompt ? isInternalSlashPrompt(prompt) : false
    },

    clearTurn: () => {
      activeClientMessageId = null
      resetTurn()
    },

    noteRefusalContinuation: () => {
      if (activeClientMessageId !== null) {
        refusalContinuationUsed = true
      }
    },

    noteQuestionPrompt: () => {
      if (activeClientMessageId !== null) {
        endedWithNonTextResult = true
      }
    },

    noteApprovalDenied: () => {
      if (activeClientMessageId !== null) {
        endedWithNonTextResult = true
      }
    },

    observeEvent: (event, isHistory = false) => {
      if (
        isHistory ||
        activeClientMessageId === null ||
        event.kind !== 'known' ||
        event.notification._meta?.isReplay === true
      ) {
        return
      }
      const { update } = event.notification
      if (
        update.sessionUpdate === 'compaction_update' ||
        input.dialect.compactionUpdate?.(update) !== undefined
      ) {
        sawCompaction = true
        return
      }
      if (update.sessionUpdate === 'agent_thought_chunk') {
        if (update.content.type === 'text' && hasVisibleAnswerText(update.content.text)) {
          hasReasoning = true
        }
        return
      }
      if (update.sessionUpdate === 'agent_message_chunk') {
        if (input.dialect.providerRetry?.(update)) {
          return
        }
        const mapped = input.dialect.notification?.('session/update', event.notification, 0)
        if (mapped?.disposition === 'map' && (mapped.failure || mapped.end)) {
          return
        }
        if (update.content.type === 'text') {
          if (hasVisibleAnswerText(update.content.text)) {
            hasVisibleTextAfterLastTool = true
          }
        } else {
          // Image, audio, or resource blocks represent non-text results.
          endedWithNonTextResult = true
        }
        return
      }
      if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        const normalized = normalize(update)
        const toolName = input.dialect.toolName?.(normalized) ?? normalized.title
        const commandText = readCommandText(normalized.rawInput)
        const deliveredImage =
          normalized.kind !== 'read' &&
          Array.isArray(normalized.content) &&
          acpToolImagePaths(normalized.content).length > 0
        const isNonText = deliveredImage || isNonTextResultToolCall(toolName, commandText)
        if (!seenToolCalls.has(update.toolCallId)) {
          seenToolCalls.add(update.toolCallId)
          hasVisibleTextAfterLastTool = false
          endedWithNonTextResult = isNonText
          nonTextToolCalls.set(update.toolCallId, isNonText)
        } else if (isNonText && !nonTextToolCalls.get(update.toolCallId)) {
          nonTextToolCalls.set(update.toolCallId, true)
          endedWithNonTextResult = true
        }
      }
    },

    evaluate: (params) => {
      if (activeClientMessageId !== params.clientMessageId || params.adopted) {
        return { action: 'ok' }
      }
      const decision = evaluateEmptyAnswer({
        normalCompletion:
          params.result.stopReason === 'end_turn' &&
          !input.dialect.hookBlock?.(params.result._meta),
        hasVisibleTextAfterLastTool,
        hasReasoning,
        stoppedOrInterrupted: params.stoppedOrInterrupted,
        refusalContinuationHandled: refusalContinuationUsed,
        hasLiveBackgroundWork: params.hasLiveBackgroundWork,
        endedWithNonTextResult: endedWithNonTextResult || params.hasPendingPrompt,
        hasExistingFailure: params.hasFailure,
        isInternalCommand: params.isInternalCommand || slashCommandPrompt,
        isCompaction: sawCompaction,
        isSilentWake: input.silentWake,
        retriesUsed,
        allowAutoNudge: input.dialect.continueAfterEmptyAnswer === true
      })
      if (decision.action === 'nudge') {
        retriesUsed += 1
        hasVisibleTextAfterLastTool = false
      }
      return decision
    }
  }
}
