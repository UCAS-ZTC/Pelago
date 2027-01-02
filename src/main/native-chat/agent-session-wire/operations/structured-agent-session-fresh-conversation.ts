// Codex and Antigravity keep the thread of a chat themselves, and carry all of it in every call. At a natural end the
// chat goes on in a fresh one that starts from overviews: the same step as a change of the model within one program.
// The chat and its record stay one. Anything running, waiting or unclear keeps the old thread.
import { agentJournalSubmissionKey } from '../../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { isPromptCommand } from '../../../../shared/agent-session/lifecycle/stopping/agent-session-stopped-history'
import { revokeHostModelFabricSessionFence } from '../../../model-fabric/model-fabric-runtime-service'
import type { StructuredAgentSessionHostSession } from '../host/structured-agent-session-host-types'
import { shouldStartAfresh } from './pelago-handoff-folded-history'
import { hasConversationHistorySinceClear } from './structured-agent-session-provider-handoff'
import {
  buildSameProviderFabricHandoff,
  syncSessionParamsFence
} from './structured-agent-session-model-fabric-switch'
import {
  sessionOwesWorkForProviderSwitch,
  tryEvictSessionChild,
  type ProviderSwitchHostContext
} from './structured-agent-session-provider-switch-readiness'

/** The programs that keep their own thread and whose employees can open the record of the chat. */
const PROGRAMS: ReadonlySet<string> = new Set(['codex', 'antigravity'])

const isOwned = ({ lease }: AgentSessionRecord): boolean =>
  lease.ownerProcess !== null || lease.claimStatus !== 'released'

/** Something only the old thread knows of, or that a person is in the middle of. */
function isInTheMiddle(record: AgentSessionRecord): boolean {
  return (
    record.pendingProviderSwitch !== undefined ||
    record.providerHandoff !== undefined ||
    record.rewind?.phase === 'prepared' ||
    record.rewind?.phase === 'provider-succeeded' ||
    (record.conversationCommand !== undefined && record.conversationCommand.state !== 'completed')
  )
}

async function hasOpenInput(session: StructuredAgentSessionHostSession, next: AgentJournalSubmission): Promise<boolean> {
  const { journal } = session
  const body = await journal.reads.itemBody(agentJournalSubmissionKey(next.clientMessageId))
  if (body?.kind !== 'message' || body.command !== undefined || body.sentAs !== undefined || isPromptCommand(body)) {
    return true
  }
  // A turn that was stopped, failed or ran into a limit may be taken up again, and only its own thread knows how.
  const before = await journal.reads.newestTurn()
  if (before?.state !== 'completed' || before.outcome !== 'success') {
    return true
  }
  const waiting = await journal.reads.pendingSubmissions()
  return (
    (journal.queuedMessages?.waitingCount() ?? 1) > 0 ||
    waiting.some(({ clientMessageId }) => clientMessageId !== next.clientMessageId) ||
    (await journal.reads.threadGoalSource()).goal !== null
  )
}

async function commit(
  context: ProviderSwitchHostContext,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  record: AgentSessionRecord,
  change: 'begins afresh' | 'returns'
): Promise<boolean> {
  const now = context.now()
  const fence = record.lease.runtimeFence
  const begun = change === 'begins afresh' ? await buildSameProviderFabricHandoff(session, record, now) : {}
  if (change === 'begins afresh' && !begun.handoff) {
    return false
  }
  const updated = await context.deps.store.updateRecord(sessionId, {
    kind: 'commit-same-provider-switch',
    commit: {
      replaceOptions: false,
      updateModelFabric: false,
      forceIsolateHandle: true,
      ...begun,
      ...(begun.handoff ? { handoff: { ...begun.handoff, mode: 'folded' as const } } : {}),
      ...(change === 'returns' ? { returnsToPrevious: true as const } : { beginsAfresh: true as const }),
      now
    }
  })
  revokeHostModelFabricSessionFence(sessionId, fence)
  syncSessionParamsFence(context.deps.store, session, sessionId, updated.lease.runtimeFence)
  context.publishWorkChanged(sessionId)
  context.publishStatus?.(sessionId)
  return true
}

/**
 * Asked before a message is handed over, in the lane of its chat. True when the chat now stands before a fresh thread;
 * the message then starts the program anew, and the folded past goes ahead of it.
 */
export async function beginFreshConversation(
  context: ProviderSwitchHostContext,
  sessionId: string,
  next: AgentJournalSubmission
): Promise<boolean> {
  const session = context.sessions.get(sessionId)
  const record = context.deps.store.getRecord(sessionId)
  if (!session || !record || !PROGRAMS.has(record.provider)) {
    return false
  }
  const { providerHandoff: handoff, providerHandleChain: chain } = record
  if (handoff?.mode === 'folded' && chain.length === 0 && !session.child && !isOwned(record)) {
    // The program did not begin the new thread the last time. The old one is still there and works.
    await commit(context, sessionId, session, record, 'returns')
    return false
  }
  if (
    chain.length === 0 ||
    isInTheMiddle(record) ||
    !(await hasConversationHistorySinceClear(session.journal, record.lease.runtimeFence)) ||
    (await hasOpenInput(session, next)) ||
    (await sessionOwesWorkForProviderSwitch(context, sessionId, session)) ||
    !(await shouldStartAfresh({
      record,
      reads: session.journal.reads,
      currentItemId: agentJournalSubmissionKey(next.clientMessageId)
    }))
  ) {
    return false
  }
  if (session.child && !(await tryEvictSessionChild(context, sessionId))) {
    return false
  }
  const latest = context.deps.store.getRecord(sessionId)
  if (
    !latest ||
    session.child !== null ||
    isOwned(latest) ||
    isInTheMiddle(latest) ||
    (await sessionOwesWorkForProviderSwitch(context, sessionId, session))
  ) {
    return false
  }
  return commit(context, sessionId, session, latest, 'begins afresh')
}
