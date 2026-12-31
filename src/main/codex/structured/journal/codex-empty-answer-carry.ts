// Carries at most one internal empty-answer continuation provider turn onto the original Codex
// journal turn and evaluates empty-answer completion using the shared predicate.
import {
  evaluateEmptyAnswer,
  type EmptyAnswerDecision
} from '../../../../shared/agent-session/lifecycle/empty-answer-guard'
import { agentJournalItemKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalTurnScope } from '../../../../shared/agent-session/journal/agent-session-journal-turn-scope'
import { CODEX_USER_INPUT_METHOD } from '../prompts/codex-prompt-registry'
import {
  buildCodexEmptyAnswerErrorRow,
  observeCodexEmptyAnswerNotification
} from './codex-empty-answer-observer'
import {
  createTrackedEmptyAnswerTurn,
  type CodexEmptyAnswerCompletionVerdict,
  type TrackedEmptyAnswerTurn
} from './codex-empty-answer-carry-state'
import type { CodexEmptyAnswerContext } from './codex-structured-journal-contracts'
import type { CodexJournalRequestOrigin } from './codex-structured-journal-translation-turn-state'
import { codexTurnLifecycleIdentity } from './codex-structured-journal-translation-turns'

export type { CodexEmptyAnswerCompletionVerdict } from './codex-empty-answer-carry-state'

export class CodexEmptyAnswerCarry {
  private current: TrackedEmptyAnswerTurn | null = null

  constructor(
    private readonly deps: {
      sessionId: string | undefined
      primaryThreadId: () => string | null
      context?: () => CodexEmptyAnswerContext | null
    }
  ) {}

  get isHolding(): boolean {
    return this.current?.awaitingContinuation === true
  }

  heldTurn(): {
    threadId: string
    originalTurnId: string
    hasReasoning: boolean
    startedAt?: number
    requestOrigin?: CodexJournalRequestOrigin
  } | null {
    if (!this.current?.awaitingContinuation) {
      return null
    }
    return {
      threadId: this.current.threadId,
      originalTurnId: this.current.originalTurnId,
      hasReasoning: this.current.hasReasoning,
      ...(this.current.startedAt !== undefined ? { startedAt: this.current.startedAt } : {}),
      ...(this.current.requestOrigin ? { requestOrigin: this.current.requestOrigin } : {})
    }
  }

  bindContinuationTurn(providerTurnId: string): void {
    if (this.current?.awaitingContinuation) {
      this.current.boundContinuationTurnId = providerTurnId
    }
  }

  peekAbandonedHeld(
    threadId: string,
    providerTurnId: string,
    ownedByUserDispatch: boolean
  ): {
    threadId: string
    originalTurnId: string
    startedAt?: number
    requestOrigin?: CodexJournalRequestOrigin
  } | null {
    if (
      threadId !== this.deps.primaryThreadId() ||
      !this.current?.awaitingContinuation ||
      this.current.threadId !== threadId
    ) {
      return null
    }
    const boundMatches = this.current.boundContinuationTurnId === providerTurnId
    if (!ownedByUserDispatch || boundMatches) {
      return null
    }
    return {
      threadId: this.current.threadId,
      originalTurnId: this.current.originalTurnId,
      ...(this.current.startedAt !== undefined ? { startedAt: this.current.startedAt } : {}),
      ...(this.current.requestOrigin ? { requestOrigin: this.current.requestOrigin } : {})
    }
  }

  onTurnStarted(
    threadId: string,
    providerTurnId: string,
    ownedByUserDispatch: boolean
  ): {
    carried: boolean
    originalTurnId?: string
    abandonedHeld?: {
      threadId: string
      originalTurnId: string
      startedAt?: number
      requestOrigin?: CodexJournalRequestOrigin
    }
  } {
    if (threadId !== this.deps.primaryThreadId()) {
      return { carried: false }
    }
    if (this.current?.awaitingContinuation && this.current.threadId === threadId) {
      const boundMatches = this.current.boundContinuationTurnId === providerTurnId
      if (ownedByUserDispatch && !boundMatches) {
        const abandoned = {
          threadId: this.current.threadId,
          originalTurnId: this.current.originalTurnId,
          ...(this.current.startedAt !== undefined ? { startedAt: this.current.startedAt } : {}),
          ...(this.current.requestOrigin ? { requestOrigin: this.current.requestOrigin } : {})
        }
        this.resetForTurn(threadId, providerTurnId)
        return { carried: false, abandonedHeld: abandoned }
      }
      this.current.awaitingContinuation = false
      this.current.boundContinuationTurnId = null
      this.current.activeProviderTurnId = providerTurnId
      this.current.hasVisibleTextAfterLastTool = false
      this.current.endedWithNonTextResult = false
      this.current.hasFailure = false
      this.current.seenItems.clear()
      this.current.nonTextItems.clear()
      return { carried: true, originalTurnId: this.current.originalTurnId }
    }
    this.resetForTurn(threadId, providerTurnId)
    return { carried: false }
  }

  scopeFor(providerTurnId: string): AgentJournalTurnScope | null {
    if (
      !this.current ||
      this.current.activeProviderTurnId !== providerTurnId ||
      this.current.originalTurnId === providerTurnId ||
      this.deps.sessionId === undefined
    ) {
      return null
    }
    return {
      kind: 'turn',
      turnItemId: agentJournalItemKey(
        codexTurnLifecycleIdentity(this.deps.sessionId, this.current.originalTurnId)
      )
    }
  }

  journalTurnId(threadId: string, providerTurnId: string): string {
    return this.current &&
      this.current.threadId === threadId &&
      this.current.activeProviderTurnId === providerTurnId
      ? this.current.originalTurnId
      : providerTurnId
  }

  providerTurnId(journalTurnId: string): string | undefined {
    if (!this.current || this.current.originalTurnId !== journalTurnId) {
      return undefined
    }
    return this.current.activeProviderTurnId ?? undefined
  }

  noteCompacted(threadId: string): void {
    if (this.current && this.current.threadId === threadId) {
      this.current.sawCompaction = true
    }
  }

  observePrompt(threadId: string, method: string): void {
    if (this.current && this.current.threadId === threadId && method === CODEX_USER_INPUT_METHOD) {
      this.current.endedWithNonTextResult = true
    }
  }

  observeNotification(threadId: string, method: string, params: unknown): void {
    if (!this.current) {
      return
    }
    observeCodexEmptyAnswerNotification(
      this.current,
      this.deps.primaryThreadId(),
      threadId,
      method,
      params
    )
  }

  evaluateCompletion(input: {
    sessionId: string
    threadId: string
    providerTurnId: string
    status: string | null
    hasErrorMessage: boolean
    isCommandTurn: boolean
    isKeptTurn: boolean
    hasPendingPrompt: boolean
    hasOutlivingActiveCommand: boolean
    startedAt?: number
    requestOrigin?: CodexJournalRequestOrigin
  }): CodexEmptyAnswerCompletionVerdict {
    const tracked =
      this.current &&
      this.current.threadId === input.threadId &&
      this.current.activeProviderTurnId === input.providerTurnId
        ? this.current
        : null
    const journalTurnId = tracked?.originalTurnId ?? input.providerTurnId
    const savedStartedAt = tracked?.startedAt ?? input.startedAt
    const savedRequestOrigin = tracked?.requestOrigin ?? input.requestOrigin
    const ctx = this.deps.context?.() ?? null
    if (!ctx || !tracked || input.threadId !== this.deps.primaryThreadId() || input.isKeptTurn) {
      return {
        action: 'ok',
        journalTurnId,
        ...(savedStartedAt !== undefined ? { savedStartedAt } : {}),
        ...(savedRequestOrigin ? { savedRequestOrigin } : {})
      }
    }
    const decision: EmptyAnswerDecision = evaluateEmptyAnswer({
      normalCompletion: input.status === 'completed',
      hasVisibleTextAfterLastTool: tracked.hasVisibleTextAfterLastTool,
      hasReasoning: tracked.hasReasoning,
      stoppedOrInterrupted:
        input.status === 'interrupted' ||
        ctx.isStoppedTurn(input.providerTurnId) ||
        ctx.isStoppedTurn(journalTurnId),
      hasLiveBackgroundWork: input.hasOutlivingActiveCommand || ctx.hasLiveBackgroundWork(),
      endedWithNonTextResult: tracked.endedWithNonTextResult || input.hasPendingPrompt,
      hasExistingFailure: tracked.hasFailure || input.hasErrorMessage || input.status === 'failed',
      isInternalCommand: input.isCommandTurn,
      isCompaction: tracked.sawCompaction,
      isSilentWake: ctx.isSilentWake,
      retriesUsed: tracked.retriesUsed,
      allowAutoNudge: ctx.canAutoNudge()
    })
    if (decision.action === 'nudge') {
      tracked.awaitingContinuation = true
      tracked.activeProviderTurnId = null
      tracked.boundContinuationTurnId = null
      tracked.retriesUsed += 1
      if (tracked.startedAt === undefined && input.startedAt !== undefined) {
        tracked.startedAt = input.startedAt
      }
      if (!tracked.requestOrigin && input.requestOrigin) {
        tracked.requestOrigin = input.requestOrigin
      }
      ctx.requestContinuation(tracked.originalTurnId, decision.prompt)
      return { action: 'nudge', originalTurnId: tracked.originalTurnId, prompt: decision.prompt }
    }
    if (decision.action === 'fail') {
      return {
        action: 'fail',
        journalTurnId,
        errorRow: buildCodexEmptyAnswerErrorRow(
          input.sessionId,
          input.threadId,
          journalTurnId,
          decision.errorText
        ),
        ...(savedStartedAt !== undefined ? { savedStartedAt } : {}),
        ...(savedRequestOrigin ? { savedRequestOrigin } : {})
      }
    }
    return {
      action: 'ok',
      journalTurnId,
      ...(savedStartedAt !== undefined ? { savedStartedAt } : {}),
      ...(savedRequestOrigin ? { savedRequestOrigin } : {})
    }
  }

  /** Clears completion tracking only once the journal sink has admitted the terminal settlement. */
  consumeCompletion(threadId: string, providerTurnId: string): void {
    if (
      this.current &&
      this.current.threadId === threadId &&
      this.current.activeProviderTurnId === providerTurnId
    ) {
      this.current = null
    }
  }

  clear(): void {
    this.current = null
  }

  private resetForTurn(threadId: string, providerTurnId: string): void {
    this.current = createTrackedEmptyAnswerTurn(threadId, providerTurnId)
  }
}
