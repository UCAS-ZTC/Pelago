import type { AgentJournalTurnLifecycle } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentJournalTurnOutcome } from '../../../../shared/agent-status/lifecycle/agent-turn-outcome'
import {
  agentJournalItemKey,
  agentJournalSubmissionKey
} from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { StructuredAgentSessionEventSink } from '../../../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import {
  CODEX_JOURNAL_ADMITTED,
  type CodexJournalTranslationAdmission,
  type CodexKeptTurnState
} from './codex-structured-journal-contracts'
import type { CodexJournalItems } from './codex-structured-journal-items'
import { CodexJournalKeptTurns } from './codex-journal-kept-turns'
import {
  CodexJournalRecentTurns,
  earlierRequestOrigin,
  type CodexJournalActiveTurns,
  type CodexJournalRequestOrigin
} from './codex-structured-journal-translation-turn-state'
import type {
  CodexDispatchEchoes,
  CodexDispatchRequestOrigin
} from '../turns/codex-structured-dispatch-echo'
import {
  codexTurnUserItemId,
  publishCodexTurnLifecycle
} from './codex-structured-journal-translation-turns'
import type { CodexContextUsageTracker } from './codex-context-usage'
import type { CodexPendingJournalPrompt } from './codex-structured-journal-settlement'
import { readCodexTurnId } from '../../app-server/codex-structured-thread-facts'
import type { CodexRowAttribution } from '../background-work/codex-subagent-linkage'
import type { CodexJournalCommandTurn } from './codex-journal-command-turn'
import { recordCodexCommandTurnClaim } from '../turns/codex-command-turn-claim'
import type { CodexEmptyAnswerCarry } from './codex-empty-answer-carry'
import {
  settleCodexHeldRecord,
  type CodexHeldEmptyAnswerRecord
} from './codex-empty-answer-settlement'
import { completeCodexJournalTurnBoundary } from './codex-turn-boundary-completion'

type TurnBoundaryEvent = {
  sessionId: string
  threadId: string
  params: unknown
  observedAt?: number
  dispatchSequenceAtReceipt?: number
}

type TurnTerminal = {
  state: 'completed' | 'interrupted'
  completedAt: number
  /** Absent or null when the provider supplied no verdict. */
  outcome?: AgentJournalTurnOutcome | null
  durationMs?: number | null
}

export class CodexJournalTurnBoundaries {
  private readonly recentTurns = new CodexJournalRecentTurns()
  private readonly kept = new CodexJournalKeptTurns()

  constructor(
    private readonly deps: {
      sink: StructuredAgentSessionEventSink
      primaryThreadId: () => string | null
      activeTurns: CodexJournalActiveTurns
      items: Pick<CodexJournalItems, 'streams' | 'activeItems' | 'ordinals'>
      pendingPrompts: Map<string, CodexPendingJournalPrompt>
      clearPromptTurn?: (threadId: string, turnId: string) => void
      flushSuppression: () => CodexJournalTranslationAdmission
      resetActivity: (threadId: string) => void
      attributionFor: CodexRowAttribution
      commands: CodexJournalCommandTurn
      emptyAnswer?: CodexEmptyAnswerCarry
      contextUsage?: Pick<CodexContextUsageTracker, 'withTurnUsage' | 'turnSettledForScope'>
      turnOpener?: CodexDispatchEchoes['turnOpener']
      now?: () => number
    }
  ) {}

  /** The agent's own view at reattach; the replay that follows only fills in content. */
  seedKept(threadId: string, turns: readonly CodexKeptTurnState[]): void {
    this.kept.seed(threadId, turns, this.deps.activeTurns)
  }

  start(event: TurnBoundaryEvent): CodexJournalTranslationAdmission {
    const turnId = readCodexTurnId(event.params)
    if (!turnId) {
      return CODEX_JOURNAL_ADMITTED
    }
    if (this.kept.isFinished(event.threadId, turnId)) {
      // Its row stays finished; its replayed rows (a child's edits too) still belong to it.
      this.deps.activeTurns.remember(event.threadId, turnId, this.receiptTime(event))
      return CODEX_JOURNAL_ADMITTED
    }
    this.deps.commands.started(event.threadId, turnId)
    const startedAt = this.receiptTime(event)
    const command =
      event.threadId === this.deps.primaryThreadId()
        ? this.deps.commands.claim(event.threadId, turnId)
        : null
    const opener = command
      ? null
      : this.replyOpener(event.threadId, turnId, event.dispatchSequenceAtReceipt)
    const abandonedHeld = command
      ? null
      : (this.deps.emptyAnswer?.peekAbandonedHeld(event.threadId, turnId, opener !== null) ?? null)
    if (abandonedHeld) {
      const heldAdmission = this.settleHeldRecord(event.sessionId, abandonedHeld, 'abort', startedAt)
      if (!heldAdmission.accepted) {
        return heldAdmission
      }
    }
    const emptyStart = command
      ? null
      : (this.deps.emptyAnswer?.onTurnStarted(event.threadId, turnId, opener !== null) ?? null)
    if (emptyStart?.carried) {
      this.deps.activeTurns.remember(
        event.threadId,
        turnId,
        startedAt,
        event.dispatchSequenceAtReceipt
      )
      this.deps.resetActivity(event.threadId)
      return CODEX_JOURNAL_ADMITTED
    }
    // Command-owned turns reuse the command's row and scope.
    const admission = command
      ? recordCodexCommandTurnClaim(this.deps.sink, agentJournalItemKey(command.identity), turnId)
      : publishCodexTurnLifecycle({
          sink: this.deps.sink,
          primaryThreadId: this.deps.primaryThreadId(),
          sessionId: event.sessionId,
          threadId: event.threadId,
          turnId,
          state: 'running',
          startedAt,
          ...(this.kept.seeded ? { neverReopen: true as const } : {}),
          ...(opener ? { userItemId: opener.userItemId, requestedAt: opener.requestedAt } : {})
        })
    if (admission.accepted) {
      this.deps.activeTurns.remember(
        event.threadId,
        turnId,
        startedAt,
        event.dispatchSequenceAtReceipt
      )
      if (opener) {
        this.deps.activeTurns.rememberRequestOrigin(event.threadId, turnId, opener)
      }
      this.deps.resetActivity(event.threadId)
    }
    return admission
  }

  /** Revises a turn only after Codex echoes the exact send inside it. */
  attributeRequest(input: {
    sessionId: string
    clientMessageId: string
    threadId: string
    turnId: string
    requestOrigin: CodexDispatchRequestOrigin
  }): CodexJournalTranslationAdmission {
    if (input.threadId !== this.deps.primaryThreadId()) {
      return CODEX_JOURNAL_ADMITTED
    }
    const requestOrigin = {
      ...input.requestOrigin,
      userItemId: agentJournalSubmissionKey(input.clientMessageId)
    }
    const activeRevision = this.deps.activeTurns.requestOriginRevision(
      input.threadId,
      input.turnId,
      requestOrigin
    )
    const settledRevision = activeRevision
      ? null
      : this.recentTurns.requestOriginRevision(input.threadId, input.turnId, requestOrigin)
    const revision = activeRevision ?? settledRevision
    if (!revision) {
      return CODEX_JOURNAL_ADMITTED
    }
    const admission = publishCodexTurnLifecycle({
      sink: this.deps.sink,
      primaryThreadId: this.deps.primaryThreadId(),
      sessionId: input.sessionId,
      threadId: input.threadId,
      turnId: input.turnId,
      state: settledRevision?.state ?? 'running',
      ...revision
    })
    if (admission.accepted) {
      if (activeRevision) {
        this.deps.activeTurns.rememberRequestOrigin(input.threadId, input.turnId, requestOrigin)
      } else if (settledRevision) {
        this.recentTurns.remember(input.threadId, settledRevision, requestOrigin)
      }
    }
    return admission
  }

  /** Only turn/completed ends a live turn, including failures preceded by an error frame. */
  complete(event: TurnBoundaryEvent): CodexJournalTranslationAdmission {
    return completeCodexJournalTurnBoundary({
      event,
      completedAt: this.receiptTime(event),
      sink: this.deps.sink,
      activeTurns: this.deps.activeTurns,
      recentTurns: this.recentTurns,
      kept: this.kept,
      items: this.deps.items,
      pendingPrompts: this.deps.pendingPrompts,
      ...(this.deps.clearPromptTurn ? { clearPromptTurn: this.deps.clearPromptTurn } : {}),
      flushSuppression: this.deps.flushSuppression,
      resetActivity: this.deps.resetActivity,
      attributionFor: this.deps.attributionFor,
      commands: this.deps.commands,
      emptyAnswer: this.deps.emptyAnswer,
      contextUsage: this.deps.contextUsage,
      requestOrigin: (threadId, turnId) => this.requestOrigin(threadId, turnId),
      ownsRecord: (threadId, turnId) => this.ownsRecord(threadId, turnId),
      settled: (threadId, turnId, terminal, savedStartedAt, savedRequestOrigin) =>
        this.settled(threadId, turnId, terminal, savedStartedAt, savedRequestOrigin)
    })
  }

  /** Settles a turn held open for an empty-answer continuation that could not open or was stopped. */
  settleHeld(sessionId: string, threadId: string, mode: 'fail' | 'abort', completedAt: number): void {
    const held = this.deps.emptyAnswer?.heldTurn()
    if (!held || held.threadId !== threadId) {
      return
    }
    const admission = this.settleHeldRecord(sessionId, held, mode, completedAt)
    if (admission.accepted) {
      this.deps.emptyAnswer?.clear()
    }
  }

  private settleHeldRecord(
    sessionId: string,
    held: CodexHeldEmptyAnswerRecord,
    mode: 'fail' | 'abort',
    completedAt: number
  ): CodexJournalTranslationAdmission {
    return settleCodexHeldRecord(
      {
        sink: this.deps.sink,
        items: this.deps.items,
        pendingPrompts: this.deps.pendingPrompts,
        attributionFor: this.deps.attributionFor,
        recentTurns: this.recentTurns,
        contextUsage: this.deps.contextUsage,
        resetActivity: this.deps.resetActivity,
        buildLifecycle: (t, id, state, outcome, at, sAt, req) =>
          this.settled(t, id, { state, outcome, completedAt: at }, sAt, req)
      },
      sessionId,
      held,
      mode,
      completedAt
    )
  }

  /** Keep terminal state and outcome together when revising the remembered turn. */
  settled(
    threadId: string,
    turnId: string,
    terminal: TurnTerminal,
    savedStartedAt?: number,
    savedRequestOrigin?: CodexJournalRequestOrigin
  ): AgentJournalTurnLifecycle {
    const kept = this.kept.timing(threadId, turnId)
    const startedAt = savedStartedAt ?? kept?.startedAt ?? this.deps.activeTurns.startedAt(threadId, turnId)
    const requestOrigin = savedRequestOrigin ?? this.requestOrigin(threadId, turnId) ?? kept?.requestOrigin
    return {
      turnId,
      state: terminal.state,
      ...(terminal.outcome ? { outcome: terminal.outcome } : {}),
      userItemId: requestOrigin?.userItemId ?? codexTurnUserItemId(threadId, turnId),
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(requestOrigin !== undefined ? { requestedAt: requestOrigin.requestedAt } : {}),
      completedAt: terminal.completedAt,
      ...(terminal.durationMs != null ? { durationMs: terminal.durationMs } : {})
    }
  }

  ownsRecord(threadId: string, turnId: string): boolean {
    return threadId === this.deps.primaryThreadId() && !this.deps.commands.isCarrying(turnId)
  }

  clear(): void {
    this.kept.clear()
    this.deps.activeTurns.clear()
    this.recentTurns.clear()
    this.deps.commands.clear()
    this.deps.emptyAnswer?.clear()
  }

  /** The earlier of the echoed and the replied opener; a reply read after turn/started counts too. */
  private requestOrigin(threadId: string, turnId: string): CodexJournalRequestOrigin | undefined {
    const echoed = this.deps.activeTurns.requestOrigin(threadId, turnId)
    const seq = this.deps.activeTurns.latestDispatchSequence(threadId, turnId)
    const replied = seq === undefined ? null : this.replyOpener(threadId, turnId, seq)
    return replied && earlierRequestOrigin(replied, echoed) ? replied : echoed
  }

  /** Codex never echoes a prompt its hook refused, so the turn/start reply names the opener. */
  private replyOpener(
    threadId: string,
    turnId: string,
    latestDispatchSequence = Number.MAX_SAFE_INTEGER
  ): CodexJournalRequestOrigin | null {
    const opener = this.deps.turnOpener?.(threadId, turnId)
    return opener && opener.requestOrigin.sequence <= latestDispatchSequence
      ? { ...opener.requestOrigin, userItemId: agentJournalSubmissionKey(opener.clientMessageId) }
      : null
  }

  private receiptTime(event: TurnBoundaryEvent): number {
    return event.observedAt ?? this.deps.now?.() ?? Date.now()
  }
}
