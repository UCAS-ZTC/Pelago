// Atomic settlement helpers for Codex empty-answer continuations and held-turn aborts/failures.
import type { AgentJournalTurnLifecycle } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { buildEmptyAnswerErrorText } from '../../../../shared/agent-session/lifecycle/empty-answer-guard'
import type { StructuredAgentSessionEventSink } from '../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import type { CodexRowAttribution } from '../background-work/codex-subagent-linkage'
import { codexCommandOutlivesTurn } from '../items/codex-command-lifecycle'
import type { CodexContextUsageTracker } from './codex-context-usage'
import type {
  CodexEmptyAnswerCarry,
  CodexEmptyAnswerCompletionVerdict
} from './codex-empty-answer-carry'
import { buildCodexEmptyAnswerErrorRow } from './codex-empty-answer-observer'
import type {
  CodexJournalTranslationAdmission,
  CodexJournalTranslator
} from './codex-structured-journal-contracts'
import type { CodexJournalItems } from './codex-structured-journal-items'
import {
  settleCodexJournalTurn,
  type CodexPendingJournalPrompt
} from './codex-structured-journal-settlement'
import type {
  CodexJournalRecentTurns,
  CodexJournalRequestOrigin
} from './codex-structured-journal-translation-turn-state'

export function evaluateCodexTurnEmptyAnswer(input: {
  emptyAnswer?: CodexEmptyAnswerCarry
  sessionId: string
  threadId: string
  turnId: string
  status: string | null
  hasErrorMessage: boolean
  isCommandTurn: boolean
  isKeptTurn: boolean
  pendingPrompts: ReadonlyMap<string, CodexPendingJournalPrompt>
  activeItems: ReadonlyMap<string, { threadId: string; item: Parameters<typeof codexCommandOutlivesTurn>[0] }>
  startedAt?: number
  requestOrigin?: CodexJournalRequestOrigin
}): { hasPendingPrompt: boolean; verdict?: CodexEmptyAnswerCompletionVerdict } {
  const hasPendingPrompt = [...input.pendingPrompts.values()].some(
    (prompt) => prompt.threadId === input.threadId && prompt.turnId === input.turnId
  )
  if (!input.emptyAnswer) {
    return { hasPendingPrompt }
  }
  const hasOutlivingActiveCommand = [...input.activeItems.values()].some(
    (active) => active.threadId === input.threadId && codexCommandOutlivesTurn(active.item)
  )
  return {
    hasPendingPrompt,
    verdict: input.emptyAnswer.evaluateCompletion({
      sessionId: input.sessionId,
      threadId: input.threadId,
      providerTurnId: input.turnId,
      status: input.status,
      hasErrorMessage: input.hasErrorMessage,
      isCommandTurn: input.isCommandTurn,
      isKeptTurn: input.isKeptTurn,
      hasPendingPrompt,
      hasOutlivingActiveCommand,
      startedAt: input.startedAt,
      requestOrigin: input.requestOrigin
    })
  }
}

export function bindCodexEmptyAnswerTranslatorHooks(
  emptyAnswer: CodexEmptyAnswerCarry,
  settleHeld: (sessionId: string, threadId: string, mode: 'fail' | 'abort', at: number) => void
): Pick<
  CodexJournalTranslator,
  | 'bindEmptyAnswerContinuationTurn'
  | 'failPendingEmptyAnswerContinuation'
  | 'abortPendingEmptyAnswerContinuation'
  | 'isHoldingEmptyAnswerContinuation'
> {
  return {
    bindEmptyAnswerContinuationTurn: (providerTurnId) =>
      emptyAnswer.bindContinuationTurn(providerTurnId),
    failPendingEmptyAnswerContinuation: (sessionId, threadId, at) =>
      settleHeld(sessionId, threadId, 'fail', at),
    abortPendingEmptyAnswerContinuation: (sessionId, threadId, at) =>
      settleHeld(sessionId, threadId, 'abort', at),
    isHoldingEmptyAnswerContinuation: () => emptyAnswer.isHolding
  }
}

export function settleCodexHeldEmptyAnswerTurn(input: {
  sink: StructuredAgentSessionEventSink
  items: Pick<CodexJournalItems, 'streams' | 'activeItems'>
  pendingPrompts: Map<string, CodexPendingJournalPrompt>
  attributionFor: CodexRowAttribution
  recentTurns: CodexJournalRecentTurns
  contextUsage?: Pick<CodexContextUsageTracker, 'withTurnUsage' | 'turnSettledForScope'>
  resetActivity: (threadId: string) => void
  buildLifecycle: (
    threadId: string,
    turnId: string,
    state: 'completed' | 'interrupted',
    outcome: 'failure' | 'cancellation',
    completedAt: number,
    savedStartedAt?: number,
    savedRequestOrigin?: CodexJournalRequestOrigin
  ) => AgentJournalTurnLifecycle
  sessionId: string
  threadId: string
  originalTurnId: string
  mode: 'fail' | 'abort'
  hasReasoning: boolean
  completedAt: number
  savedStartedAt?: number
  savedRequestOrigin?: CodexJournalRequestOrigin
}): CodexJournalTranslationAdmission {
  const state = input.mode === 'abort' ? 'interrupted' : 'completed'
  const outcome = input.mode === 'abort' ? 'cancellation' : 'failure'
  const lifecycle = input.buildLifecycle(
    input.threadId,
    input.originalTurnId,
    state,
    outcome,
    input.completedAt,
    input.savedStartedAt,
    input.savedRequestOrigin
  )
  const settledTurn =
    input.contextUsage?.withTurnUsage(input.sessionId, input.originalTurnId, lifecycle) ?? lifecycle
  const errorMutations =
    input.mode === 'fail'
      ? [
          buildCodexEmptyAnswerErrorRow(
            input.sessionId,
            input.threadId,
            input.originalTurnId,
            buildEmptyAnswerErrorText(input.hasReasoning)
          )
        ]
      : []
  const admission = settleCodexJournalTurn({
    sink: input.sink,
    sessionId: input.sessionId,
    threadId: input.threadId,
    turnId: input.originalTurnId,
    turnLifecycle: settledTurn,
    completedAt: input.completedAt,
    turnEnd: state,
    streams: input.items.streams,
    activeItems: input.items.activeItems,
    pendingPrompts: input.pendingPrompts,
    attributionFor: input.attributionFor,
    commandEnd: errorMutations
  })
  if (admission.accepted) {
    input.recentTurns.remember(input.threadId, lifecycle, input.savedRequestOrigin)
    input.contextUsage?.turnSettledForScope(
      input.sessionId,
      input.originalTurnId,
      input.attributionFor(input.threadId, input.originalTurnId).turnScope,
      true
    )
    input.resetActivity(input.threadId)
  }
  return admission
}

export type CodexHeldEmptyAnswerRecord = {
  threadId: string
  originalTurnId: string
  hasReasoning?: boolean
  startedAt?: number
  requestOrigin?: CodexJournalRequestOrigin
}

export function settleCodexHeldRecord(
  deps: Pick<
    Parameters<typeof settleCodexHeldEmptyAnswerTurn>[0],
    | 'sink'
    | 'items'
    | 'pendingPrompts'
    | 'attributionFor'
    | 'recentTurns'
    | 'contextUsage'
    | 'resetActivity'
    | 'buildLifecycle'
  >,
  sessionId: string,
  held: CodexHeldEmptyAnswerRecord,
  mode: 'fail' | 'abort',
  completedAt: number
): CodexJournalTranslationAdmission {
  return settleCodexHeldEmptyAnswerTurn({
    ...deps,
    sessionId,
    threadId: held.threadId,
    originalTurnId: held.originalTurnId,
    mode,
    hasReasoning: mode === 'fail' && held.hasReasoning === true,
    completedAt,
    savedStartedAt: held.startedAt,
    savedRequestOrigin: held.requestOrigin
  })
}
