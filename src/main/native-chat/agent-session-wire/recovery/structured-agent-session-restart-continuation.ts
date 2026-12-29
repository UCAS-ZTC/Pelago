// Continue interrupted work only after opt-in; verify prior actions and attribute the instruction to Orca.

import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  agentSessionRefusalReference,
  type AgentSessionRefusalReference,
  type AgentSessionWireRefusal
} from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import {
  refusedBy,
  settledVerdict,
  type ContinuationSubmission
} from './structured-agent-session-continuation-verdict'
import {
  agentSessionSendSubmission,
  type AgentSessionMutationEnvelope,
  type AgentSessionMutationResult,
  type AgentSessionSendResult
} from '../../../../shared/agent-session/agent-session-wire'
import type { AgentSessionJournal } from '../../agent-session-journal/journal-store'
import { AgentSessionPreDispatchError } from '../operations/structured-agent-session-operation-settlement'
import { continuationEnvelopeOf } from './structured-agent-session-restart-continuation-envelope'
import {
  noteRestartContinuationOutcome,
  noteRestartNotContinued,
  restartNoteWriter
} from './structured-agent-session-restart-continuation-notes'
import type { AgentSessionResumeMarker } from '../../../../shared/agent-session/lifecycle/resume/agent-session-resume-marker'
import type { StructuredAgentSessionLogger } from '../host/structured-agent-session-logger'
import { liftStructuredQueueRestartHold } from '../delivery/structured-agent-session-queued-pause'

/** Envelope acceptance proves only host ownership; preserve provider pending/unknown/rejected outcomes. */
export type StructuredAgentSessionContinuationOutcome = {
  sessionId: string
  outcome: 'continued' | 'pending' | 'unknown' | 'refused'
  reason?: string
  /** Startup refusal; reason then carries its code. */
  refusal?: AgentSessionRefusalReference
}

export type StructuredAgentSessionContinuationHost = {
  sessions: ReadonlyMap<string, { journal: AgentSessionJournal }>
  /** Record fence, even for closed conversations; null means no record. */
  conversationFence: (sessionId: string) => number | null
  send: (input: {
    envelope: AgentSessionMutationEnvelope
    body: AgentJournalMessageItem
    continuation?: true
    beforeRun?: () => void | Promise<void>
  }) => Promise<AgentSessionMutationResult<AgentSessionSendResult>>
  awaitSendSettlement: (
    sessionId: string,
    clientMessageId: string
  ) => Promise<{ value: AgentSessionSendResult } | undefined>
  awaitSendHandedOver: (
    sessionId: string,
    clientMessageId: string
  ) => Promise<{ value: AgentSessionSendResult } | undefined>
  awaitSendDispatched: (
    sessionId: string,
    clientMessageId: string
  ) => Promise<{ value: AgentSessionSendResult } | undefined>
  logger: StructuredAgentSessionLogger
  now: () => number
  /** Recheck under acceptance serialization so the first post-restart message wins. */
  stillResumable: (marker: AgentSessionResumeMarker) => Promise<boolean>
}

/** Bind serialized acceptance checks, settlement waits and attribution notes to the host. */
export function continuationDeps(
  host: Omit<StructuredAgentSessionContinuationHost, 'stillResumable'>,
  stillWanted: () => Promise<boolean>,
  continuedNote?: string
): StructuredAgentSessionContinuationDeps {
  return {
    currentFence: host.conversationFence,
    send: (input) =>
      host.send({
        ...input,
        continuation: true,
        beforeRun: async () => {
          if (!(await stillWanted())) {
            throw new RestartContinuationSupersededError()
          }
        }
      }),
    awaitSettlement: async (sessionId, clientMessageId) =>
      agentSessionSendSubmission(
        (await host.awaitSendSettlement(sessionId, clientMessageId))?.value
      ),
    awaitHandedOver: async (sessionId, clientMessageId) =>
      agentSessionSendSubmission(
        (await host.awaitSendHandedOver(sessionId, clientMessageId))?.value
      ),
    awaitDispatched: async (sessionId, clientMessageId) =>
      agentSessionSendSubmission(
        (await host.awaitSendDispatched(sessionId, clientMessageId))?.value
      ),
    logger: host.logger,
    note: restartNoteWriter(host),
    ...(continuedNote ? { continuedNote } : {}),
    liftRestartHold: async (sessionId) => {
      const session = host.sessions.get(sessionId)
      const fence = host.conversationFence(sessionId)
      if (session && fence !== null) {
        await liftStructuredQueueRestartHold(session.journal, fence)
      }
    }
  }
}

export const RESTART_CONTINUATION_SUPERSEDED = 'agent_session_restart_work_superseded'

/** Pre-dispatch proof that supersession delivered nothing. */
export class RestartContinuationSupersededError extends AgentSessionPreDispatchError {
  constructor() {
    super(RESTART_CONTINUATION_SUPERSEDED)
    this.name = 'RestartContinuationSupersededError'
  }
}

export type StructuredAgentSessionContinuationDeps = {
  currentFence: (sessionId: string) => number | null
  send: (input: {
    envelope: AgentSessionMutationEnvelope
    body: AgentJournalMessageItem
  }) => Promise<{
    ok: boolean
    refusal?: AgentSessionWireRefusal
    /** Provider verdict is in submission; queued exists only for host return-type compatibility. */
    value?: { submission?: { dispatchState?: string; reason?: string | null }; queued?: unknown }
  }>
  /** Send acceptance may still be pending; await delivery verdict, with undefined proving nothing. */
  awaitSettlement: (
    sessionId: string,
    clientMessageId: string
  ) => Promise<ContinuationSubmission | undefined>
  /** Wait for handover/rejection; undefined means the wait ended without proof. */
  awaitHandedOver: (
    sessionId: string,
    clientMessageId: string
  ) => Promise<ContinuationSubmission | undefined>
  /** Provider's own answer, past a turn that ended without taking the send; undefined proves nothing. */
  awaitDispatched: (
    sessionId: string,
    clientMessageId: string
  ) => Promise<ContinuationSubmission | undefined>
  /** Attribute host continuation/failure; older clients render tone as plain text. */
  note: (sessionId: string, text: string, tone?: 'error' | 'warning') => Promise<void>
  /** Optional custom success note (e.g. automatic recovery of handed-over work). */
  continuedNote?: string
  /** Release cards held only by the restart once the person's continuation is accepted. */
  liftRestartHold: (sessionId: string) => Promise<void>
  /** Required to report best-effort note failures. */
  logger: StructuredAgentSessionLogger
  /** Answer at acceptance; caller reports pre-acceptance refusal without duplicate retry notes. */
  answerAtAcceptance?: true
}

export type StartedStructuredAgentSessionContinuation =
  | { done: StructuredAgentSessionContinuationOutcome }
  | { verdict: () => Promise<StructuredAgentSessionContinuationOutcome> }

/** Return at handover/start failure, or optional acceptance; await provider verdict separately from batch slots. */
export async function startStructuredAgentSessionContinuation(
  deps: StructuredAgentSessionContinuationDeps,
  sessionId: string,
  marker: Pick<AgentSessionResumeMarker, 'activity'>,
  continuationId: string
): Promise<StartedStructuredAgentSessionContinuation> {
  let started: StartedStructuredAgentSessionContinuation
  try {
    started = await sendContinuation(deps, sessionId, marker, continuationId)
  } catch (error) {
    // Supersession is not failure and needs no chat note.
    if (!(error instanceof RestartContinuationSupersededError) && !deps.answerAtAcceptance) {
      await noteRestartNotContinued(deps, sessionId, 'refused')
    }
    throw error
  }
  if ('done' in started) {
    if (!(deps.answerAtAcceptance && started.done.outcome === 'refused')) {
      await noteRestartContinuationOutcome(deps, sessionId, started.done)
    }
    return started
  }
  const { verdict } = started
  return {
    verdict: async () => {
      const outcome = await verdict()
      await noteRestartContinuationOutcome(deps, sessionId, outcome)
      return outcome
    }
  }
}

async function sendContinuation(
  deps: StructuredAgentSessionContinuationDeps,
  sessionId: string,
  marker: Pick<AgentSessionResumeMarker, 'activity'>,
  continuationId: string
): Promise<StartedStructuredAgentSessionContinuation> {
  const fence = deps.currentFence(sessionId)
  if (fence === null) {
    return { done: { sessionId, outcome: 'refused', reason: 'agent_session_not_attached' } }
  }
  const { envelope, body } = await continuationEnvelopeOf(sessionId, fence, marker, continuationId)
  const sent = await deps.send({ envelope, body }).catch((error: unknown) => {
    if (error instanceof AgentSessionPreDispatchError) {
      throw error
    }
    // Persistence can fail after dispatch; a thrown send is not proof of non-delivery.
    deps.logger.warn('sending a restart continuation failed', {
      scope: 'restart-continuation-send',
      sessionId
    })
    return null
  })
  if (!sent) {
    return { done: { sessionId, outcome: 'unknown' } }
  }
  if (!sent.ok) {
    return {
      done: {
        sessionId,
        outcome: 'refused',
        reason: sent.refusal?.code ?? 'agent_session_send_failed',
        ...(sent.refusal ? { refusal: agentSessionRefusalReference(sent.refusal) } : {})
      }
    }
  }
  const clientMessageId = envelope.clientOperationId
  const handOver = () => deps.awaitHandedOver(sessionId, clientMessageId).catch(() => undefined)
  const settle = (handedOver: ContinuationSubmission | undefined) =>
    settledVerdict(deps, sessionId, clientMessageId, handedOver ?? sent.value?.submission)
  if (deps.answerAtAcceptance) {
    // Startup may outlast the client’s wait; verdict notes report later refusal.
    return { verdict: async () => settle(await handOver()) }
  }
  const handedOver = await handOver()
  if (handedOver?.dispatchState === 'rejected') {
    return { done: refusedBy(sessionId, handedOver) }
  }
  return { verdict: () => settle(handedOver) }
}
