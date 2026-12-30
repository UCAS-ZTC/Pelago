// Adapter-side Codex empty-answer continuation launcher: sends one internal `turn/start` without
// arming `dispatchEchoes` (so no user row appears and actsFor stays unchanged) and settles the
// held journal turn cleanly if the continuation cannot start or is interrupted before opening.
import { readCodexTurnId } from '../../app-server/codex-structured-thread-facts'
import type { CodexEmptyAnswerContext } from '../journal/codex-structured-journal-contracts'
import type { CodexSession } from '../session-lifecycle/codex-structured-session-state'

export function abortCodexEmptyAnswerOnDispatch(
  session: CodexSession,
  sessionId: string,
  now: number
): void {
  if (session.translator?.isHoldingEmptyAnswerContinuation?.()) {
    session.translator.abortPendingEmptyAnswerContinuation?.(sessionId, session.threadId, now)
  }
}

function buildContinuationTurnParams(
  session: CodexSession,
  prompt: string
): Record<string, unknown> {
  const requested: Record<string, string> = {
    interactionMode: 'default',
    ...session.appliedTurnOptions
  }
  const { interactionMode, ...nativeOptions } = requested
  const model = nativeOptions.model ?? session.reportedOptions.model
  const effort = nativeOptions.effort ?? session.reportedOptions.effort ?? null
  const collaborationMode = {
    mode: interactionMode,
    settings: {
      ...(model ? { model } : {}),
      reasoning_effort: effort,
      developer_instructions: null
    }
  }
  return {
    threadId: session.threadId,
    input: [{ type: 'text', text: prompt }],
    ...nativeOptions,
    collaborationMode
  }
}

export function createCodexEmptyAnswerSessionContext(input: {
  sessionId: string
  sessions: ReadonlyMap<string, CodexSession>
  requestTimeoutMs?: number
  now: () => number
}): () => CodexEmptyAnswerContext | null {
  const { sessionId, sessions, requestTimeoutMs, now } = input
  return () => {
    const session = sessions.get(sessionId)
    if (!session) {
      return null
    }
    return {
      isSilentWake: session.readOnly === 'look-around' || session.readOnly === 'reply-only',
      isStoppedTurn: (turnId) => session.ended || session.abortedTurnIds?.has(turnId) === true,
      hasLiveBackgroundWork: () => {
        const open = session.backgroundTasks.relayOpenWork(false)
        return open.command.length > 0 || open.turn.length > 0
      },
      canAutoNudge: () => !session.ended && !session.connection.closed && !session.dispatchPending,
      requestContinuation: (originalTurnId, prompt) => {
        void launchCodexEmptyAnswerContinuation({
          sessionId,
          session,
          sessions,
          originalTurnId,
          prompt,
          requestTimeoutMs,
          now
        })
      }
    }
  }
}

async function launchCodexEmptyAnswerContinuation(input: {
  sessionId: string
  session: CodexSession
  sessions: ReadonlyMap<string, CodexSession>
  originalTurnId: string
  prompt: string
  requestTimeoutMs?: number
  now: () => number
}): Promise<void> {
  const { sessionId, session, sessions, originalTurnId, prompt, requestTimeoutMs, now } = input
  const isCurrent = (): boolean =>
    !session.ended && !session.connection.closed && sessions.get(sessionId) === session
  if (!isCurrent()) {
    session.translator?.failPendingEmptyAnswerContinuation?.(sessionId, session.threadId, now())
    return
  }
  if (session.dispatchPending) {
    session.translator?.abortPendingEmptyAnswerContinuation?.(sessionId, session.threadId, now())
    return
  }
  try {
    const reply = await session.connection.request(
      'turn/start',
      buildContinuationTurnParams(session, prompt),
      {
        ...(requestTimeoutMs !== undefined ? { timeoutMs: requestTimeoutMs } : {}),
        onReply: (raw) => {
          const nextTurnId = readCodexTurnId(raw)
          if (nextTurnId) {
            session.translator?.bindEmptyAnswerContinuationTurn?.(nextTurnId)
          }
        }
      }
    )
    const nextTurnId = readCodexTurnId(reply)
    if (nextTurnId) {
      session.translator?.bindEmptyAnswerContinuationTurn?.(nextTurnId)
    } else if (isCurrent()) {
      session.translator?.failPendingEmptyAnswerContinuation?.(sessionId, session.threadId, now())
    }
  } catch {
    if (session.abortedTurnIds?.has(originalTurnId)) {
      session.translator?.abortPendingEmptyAnswerContinuation?.(sessionId, session.threadId, now())
    } else {
      session.translator?.failPendingEmptyAnswerContinuation?.(sessionId, session.threadId, now())
    }
  }
}
