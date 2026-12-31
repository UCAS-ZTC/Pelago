// State types and initial-state builder for Codex empty-answer turn carry tracking.
import type { JournalLifecycleIdentityMutationInput } from '../../../native-chat/agent-session-journal/writing/journal-lifecycle-mutation'
import type { CodexEmptyAnswerObservedState } from './codex-empty-answer-observer'
import type { CodexJournalRequestOrigin } from './codex-structured-journal-translation-turn-state'

export type TrackedEmptyAnswerTurn = CodexEmptyAnswerObservedState & {
  originalTurnId: string
  boundContinuationTurnId: string | null
  awaitingContinuation: boolean
  retriesUsed: number
  startedAt?: number
  requestOrigin?: CodexJournalRequestOrigin
}

export type CodexEmptyAnswerCompletionVerdict =
  | {
      action: 'ok'
      journalTurnId: string
      savedStartedAt?: number
      savedRequestOrigin?: CodexJournalRequestOrigin
    }
  | { action: 'nudge'; originalTurnId: string; prompt: string }
  | {
      action: 'fail'
      journalTurnId: string
      errorRow: JournalLifecycleIdentityMutationInput
      savedStartedAt?: number
      savedRequestOrigin?: CodexJournalRequestOrigin
    }

export function createTrackedEmptyAnswerTurn(
  threadId: string,
  providerTurnId: string
): TrackedEmptyAnswerTurn {
  return {
    threadId,
    originalTurnId: providerTurnId,
    activeProviderTurnId: providerTurnId,
    boundContinuationTurnId: null,
    awaitingContinuation: false,
    retriesUsed: 0,
    hasVisibleTextAfterLastTool: false,
    hasReasoning: false,
    endedWithNonTextResult: false,
    sawCompaction: false,
    hasFailure: false,
    seenItems: new Set(),
    nonTextItems: new Map()
  }
}
