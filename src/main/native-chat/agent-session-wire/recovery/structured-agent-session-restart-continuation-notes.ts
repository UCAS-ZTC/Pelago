// Journal status notes for restart continuation attempts, extracted so the continuation module stays focused.

import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  AgentSessionRefusalError,
  agentSessionRefusalFromReference
} from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { AgentSessionResumeMarker } from '../../../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import { RESTART_CONTINUATION_ROW_PREFIX } from '../../../../shared/agent-session/lifecycle/stopping/agent-session-stop-row-identity'
import {
  AGENT_SESSION_RESTART_CONTINUATION_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE,
  AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE
} from '../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import {
  continuationDeps,
  startStructuredAgentSessionContinuation,
  type StructuredAgentSessionContinuationDeps,
  type StructuredAgentSessionContinuationHost,
  type StructuredAgentSessionContinuationOutcome
} from './structured-agent-session-restart-continuation'
import type { RestartContinuationOptions } from './structured-agent-session-restart-resume-contract'

/** Personal messages meet these refusals too; advise retry instead. */
const OWNERSHIP_REFUSALS = new Set([
  'agent_session_conflict',
  'agent_session_ownership_unknown',
  'execution_owner_reconciling'
])

export function restartNoteWriter(
  host: Pick<StructuredAgentSessionContinuationHost, 'sessions' | 'conversationFence' | 'now'>
): StructuredAgentSessionContinuationDeps['note'] {
  return async (sessionId, text, tone) => {
    const session = host.sessions.get(sessionId)
    const fence = host.conversationFence(sessionId)
    if (!session || fence === null) {
      return
    }
    await session.journal.appendItem(
      {
        provider: 'orca',
        clientMessageId: `${RESTART_CONTINUATION_ROW_PREFIX}${sessionId}:${host.now()}`
      },
      { kind: 'status', text, ...(tone ? { tone } : {}) },
      { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
    )
  }
}

export async function noteRestartContinuationOutcome(
  deps: Pick<
    StructuredAgentSessionContinuationDeps,
    'note' | 'logger' | 'liftRestartHold' | 'continuedNote'
  >,
  sessionId: string,
  result: StructuredAgentSessionContinuationOutcome
): Promise<void> {
  if (result.outcome === 'continued') {
    try {
      await deps.liftRestartHold(sessionId)
    } catch {
      deps.logger.warn('releasing queued messages after a restart continuation failed', {
        scope: 'restart-continuation-queue',
        sessionId
      })
    }
    // Attribute only accepted dispatch; note failure must not turn delivered work into failure.
    try {
      await deps.note(sessionId, deps.continuedNote ?? AGENT_SESSION_RESTART_CONTINUATION_NOTE)
    } catch {
      reportRestartNoteFailed(deps, sessionId)
    }
  } else {
    await noteRestartNotContinued(
      deps,
      sessionId,
      result.outcome !== 'refused'
        ? 'unconfirmed'
        : OWNERSHIP_REFUSALS.has(result.reason ?? '')
          ? 'not-connected'
          : 'refused'
    )
  }
}

/** Persist failure in chat beyond transient toast/dialog state. */
export async function noteRestartNotContinued(
  deps: Pick<StructuredAgentSessionContinuationDeps, 'note' | 'logger'>,
  sessionId: string,
  outcome: 'refused' | 'not-connected' | 'unconfirmed'
): Promise<void> {
  try {
    await (outcome === 'unconfirmed'
      ? deps.note(sessionId, AGENT_SESSION_RESTART_CONTINUATION_UNCONFIRMED_NOTE, 'warning')
      : deps.note(
          sessionId,
          outcome === 'refused'
            ? AGENT_SESSION_RESTART_CONTINUATION_REFUSED_NOTE
            : AGENT_SESSION_RESTART_NOT_CONNECTED_NOTE,
          'error'
        ))
  } catch {
    reportRestartNoteFailed(deps, sessionId)
  }
}

/** Omit errors that may contain private recovery payloads. */
function reportRestartNoteFailed(
  deps: Pick<StructuredAgentSessionContinuationDeps, 'logger'>,
  sessionId: string
): void {
  deps.logger.warn('writing a restart continuation note failed', {
    scope: 'restart-continuation-note',
    sessionId
  })
}

/** Dispatches one marker's continuation and records its synchronous refusal or asynchronous verdict. */
export async function continueRestartMarker(input: {
  host: StructuredAgentSessionContinuationHost
  marker: AgentSessionResumeMarker
  continuationId: string
  continuedNote?: RestartContinuationOptions['continuedNote']
  continued: StructuredAgentSessionContinuationOutcome[]
  verdicts: Promise<void>[]
  onVerdict: (outcome: StructuredAgentSessionContinuationOutcome) => void
}): Promise<void> {
  const { host, marker, continuationId, continuedNote, continued, verdicts, onVerdict } = input
  const note =
    typeof continuedNote === 'function' ? continuedNote(marker.sessionId) : continuedNote
  const started = await startStructuredAgentSessionContinuation(
    continuationDeps(host, () => host.stillResumable(marker), note),
    marker.sessionId,
    marker,
    continuationId
  )
  if ('done' in started) {
    continued.push(started.done)
    onVerdict(started.done)
    const { outcome, reason, refusal } = started.done
    if (outcome === 'refused') {
      // Preserve refusal details beside the filed code.
      throw refusal
        ? new AgentSessionRefusalError(agentSessionRefusalFromReference(refusal, refusal.code))
        : new Error(reason ?? 'agent_session_continuation_refused')
    }
    return
  }
  verdicts.push(
    started.verdict().then((outcome) => {
      continued.push(outcome)
      onVerdict(outcome)
    })
  )
}
