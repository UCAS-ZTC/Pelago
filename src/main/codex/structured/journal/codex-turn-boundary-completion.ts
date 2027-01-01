// Extracted turn-completion settlement for CodexJournalTurnBoundaries to keep turn-boundary logic modular.
import type { AgentJournalTurnLifecycle } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalTurnOutcome } from '../../../../shared/agent-status/lifecycle/agent-turn-outcome'
import { readRecord, readString } from '../../app-server/codex-item-field-readers'
import {
  readCodexTurnDurationMs,
  readCodexTurnId,
  readCodexTurnStatus
} from '../../app-server/codex-structured-thread-facts'
import type { CodexRowAttribution } from '../background-work/codex-subagent-linkage'
import type { CodexContextUsageTracker } from './codex-context-usage'
import type { CodexEmptyAnswerCarry } from './codex-empty-answer-carry'
import { evaluateCodexTurnEmptyAnswer } from './codex-empty-answer-settlement'
import {
  writeCodexCommandFailure,
  type CodexJournalCommandTurn
} from './codex-journal-command-turn'
import type { CodexJournalKeptTurns } from './codex-journal-kept-turns'
import {
  CODEX_JOURNAL_ADMITTED,
  type CodexJournalTranslationAdmission
} from './codex-structured-journal-contracts'
import type { CodexJournalItems } from './codex-structured-journal-items'
import {
  settleCodexJournalTurn,
  type CodexPendingJournalPrompt
} from './codex-structured-journal-settlement'
import type {
  CodexJournalActiveTurns,
  CodexJournalRecentTurns,
  CodexJournalRequestOrigin
} from './codex-structured-journal-translation-turn-state'
import {
  codexTurnLifecycleState,
  codexTurnOutcome
} from './codex-structured-journal-translation-turns'
import type { StructuredAgentSessionEventSink } from '../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'

export function completeCodexJournalTurnBoundary(input: {
  event: { sessionId: string; threadId: string; params: unknown }
  completedAt: number
  sink: StructuredAgentSessionEventSink
  activeTurns: CodexJournalActiveTurns
  recentTurns: CodexJournalRecentTurns
  kept: CodexJournalKeptTurns
  items: Pick<CodexJournalItems, 'streams' | 'activeItems' | 'ordinals'>
  pendingPrompts: Map<string, CodexPendingJournalPrompt>
  clearPromptTurn?: (threadId: string, turnId: string) => void
  flushSuppression: () => CodexJournalTranslationAdmission
  resetActivity: (threadId: string) => void
  attributionFor: CodexRowAttribution
  commands: CodexJournalCommandTurn
  emptyAnswer?: CodexEmptyAnswerCarry
  contextUsage?: Pick<CodexContextUsageTracker, 'withTurnUsage' | 'turnSettledForScope'>
  requestOrigin: (threadId: string, turnId: string) => CodexJournalRequestOrigin | undefined
  ownsRecord: (threadId: string, turnId: string) => boolean
  settled: (
    threadId: string,
    turnId: string,
    terminal: {
      state: 'completed' | 'interrupted'
      outcome: AgentJournalTurnOutcome | null
      completedAt: number
      durationMs: number | null
    },
    savedStartedAt?: number,
    savedRequestOrigin?: CodexJournalRequestOrigin
  ) => AgentJournalTurnLifecycle
}): CodexJournalTranslationAdmission {
  const { event, completedAt } = input
  const suppressionAdmission = input.flushSuppression()
  if (!suppressionAdmission.accepted) {
    return suppressionAdmission
  }
  const turnId = readCodexTurnId(event.params) ?? input.activeTurns.current(event.threadId)
  if (!turnId) {
    return CODEX_JOURNAL_ADMITTED
  }
  const status = readCodexTurnStatus(event.params)
  const turnErrorMessage = readString(
    readRecord(readRecord(readRecord(event.params).turn).error),
    'message'
  )
  const requestOrigin = input.requestOrigin(event.threadId, turnId)
  const { hasPendingPrompt, verdict: emptyVerdict } = evaluateCodexTurnEmptyAnswer({
    emptyAnswer: input.emptyAnswer,
    sessionId: event.sessionId,
    threadId: event.threadId,
    turnId,
    status,
    hasErrorMessage: turnErrorMessage !== null,
    isCommandTurn: input.commands.isCarrying(turnId),
    isKeptTurn: input.kept.timing(event.threadId, turnId) !== undefined,
    pendingPrompts: input.pendingPrompts,
    activeItems: input.items.activeItems,
    startedAt: input.activeTurns.startedAt(event.threadId, turnId),
    requestOrigin
  })
  if (emptyVerdict?.action === 'nudge') {
    const admission = settleCodexJournalTurn({
      sink: input.sink,
      sessionId: event.sessionId,
      threadId: event.threadId,
      turnId,
      turnLifecycle: null,
      completedAt,
      turnEnd: 'completed',
      streams: input.items.streams,
      activeItems: input.items.activeItems,
      pendingPrompts: input.pendingPrompts,
      ...(input.clearPromptTurn ? { clearPromptTurn: input.clearPromptTurn } : {}),
      attributionFor: input.attributionFor,
      settlementId: `turn-nudge:${event.sessionId}:${event.threadId}:${turnId}`
    })
    if (!admission.accepted) {
      return admission
    }
    input.items.ordinals.forgetTurn(event.threadId, turnId)
    input.activeTurns.forget(event.threadId, turnId)
    input.resetActivity(event.threadId)
    return admission
  }
  const commandEnd = writeCodexCommandFailure(
    input.sink,
    input.commands.end(turnId, {
      threadId: event.threadId,
      status,
      error: turnErrorMessage,
      completedAt
    })
  )
  if (!commandEnd.admission.accepted) {
    return commandEnd.admission
  }
  const journalTurnId = emptyVerdict?.journalTurnId ?? turnId
  const finalState = emptyVerdict?.action === 'fail' ? 'completed' : codexTurnLifecycleState(status)
  const finalOutcome = emptyVerdict?.action === 'fail' ? 'failure' : codexTurnOutcome(status)
  // Stop settles an unstarted send; do not invent a turn record without observed work.
  const ranNothing =
    status === 'interrupted' &&
    journalTurnId === turnId &&
    !input.activeTurns.has(event.threadId, turnId) &&
    !input.items.ordinals.hasItems(event.threadId, turnId) &&
    !hasPendingPrompt
  const turnLifecycle =
    input.ownsRecord(event.threadId, turnId) && !ranNothing
      ? input.settled(
          event.threadId,
          journalTurnId,
          {
            state: finalState,
            outcome: finalOutcome,
            completedAt,
            durationMs: readCodexTurnDurationMs(event.params)
          },
          emptyVerdict?.savedStartedAt,
          emptyVerdict?.savedRequestOrigin
        )
      : null
  const settledTurnLifecycle =
    input.contextUsage?.withTurnUsage(event.sessionId, journalTurnId, turnLifecycle) ?? turnLifecycle
  const latestDispatchSequence = input.activeTurns.latestDispatchSequence(event.threadId, turnId)
  const commandMutations =
    emptyVerdict?.action === 'fail'
      ? [...commandEnd.mutations, emptyVerdict.errorRow]
      : commandEnd.mutations
  const admission = settleCodexJournalTurn({
    sink: input.sink,
    sessionId: event.sessionId,
    threadId: event.threadId,
    turnId,
    turnLifecycle: settledTurnLifecycle,
    completedAt,
    turnEnd: finalState,
    streams: input.items.streams,
    activeItems: input.items.activeItems,
    pendingPrompts: input.pendingPrompts,
    ...(input.clearPromptTurn ? { clearPromptTurn: input.clearPromptTurn } : {}),
    attributionFor: input.attributionFor,
    commandEnd: commandMutations,
    reuse: input.commands.settlementReuse(event.threadId, turnId)
  })
  if (admission.accepted) {
    input.emptyAnswer?.consumeCompletion(event.threadId, turnId)
    if (turnLifecycle) {
      input.recentTurns.remember(
        event.threadId,
        turnLifecycle,
        emptyVerdict?.savedRequestOrigin ?? requestOrigin,
        latestDispatchSequence
      )
    }
    input.contextUsage?.turnSettledForScope(
      event.sessionId,
      journalTurnId,
      input.attributionFor(event.threadId, turnId).turnScope,
      settledTurnLifecycle !== null
    )
    input.items.ordinals.forgetTurn(event.threadId, turnId)
    input.activeTurns.forget(event.threadId, turnId)
    input.commands.settled(event.threadId, turnId, completedAt)
    input.resetActivity(event.threadId)
  }
  return admission
}
