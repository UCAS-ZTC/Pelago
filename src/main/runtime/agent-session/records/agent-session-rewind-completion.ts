import {
  cancelAgentSessionUsageLimitContinue,
  type UsageLimitContinueIdentity
} from '../../../../shared/agent-session/lifecycle/stopping/agent-session-usage-limit-continue'
import type { AgentJournalCursor } from '../../../../shared/agent-session/journal/agent-session-journal-identity'
import type { AgentSessionRewindRecord } from '../../../../shared/agent-session/lifecycle/rewind/agent-session-rewind'
import type { AgentSessionStoreState } from './agent-session-store-state'
import { withoutAgentSessionInstructionsKey } from './agent-session-instructions-receipt'
import { settleAgentSessionOperationInto } from '../ownership/agent-session-operation-admission'
import {
  agentSessionProviderHandleChainHead,
  appendAgentSessionProviderHandleLink
} from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { agentSessionProviderHandleKey } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'

function rewindProviderChain(
  record: AgentSessionRecord,
  rewind: AgentSessionRewindRecord,
  fence: number
) {
  const fork = rewind.providerFork
  const head = agentSessionProviderHandleChainHead(record.providerHandleChain)?.handle
  if (!fork?.materialized || head?.nativeId === fork.sessionId) {
    return record.providerHandleChain
  }
  if (!head || head.nativeId !== fork.replacesSessionId) {
    throw new Error('agent_session_rewind:stale-provider')
  }
  return appendAgentSessionProviderHandleLink(record.providerHandleChain, {
    linkId: `rewind-${fork.sessionId}`,
    handle: {
      transport: head.transport,
      agent: head.agent,
      nativeId: fork.sessionId,
      ...(fork.resumeCursor ? { resumeCursor: fork.resumeCursor } : {})
    },
    origin: 'forked',
    mintedAtFence: fence,
    observedAt: Date.now(),
    forkedFromKey: agentSessionProviderHandleKey(head)
  })
}

export function commitAgentSessionRewindCompletion(
  draft: AgentSessionStoreState,
  sessionId: string,
  fence: number,
  rewind: AgentSessionRewindRecord,
  cursor: AgentJournalCursor,
  cancel?: UsageLimitContinueIdentity,
  childBoundary?: NonNullable<AgentSessionRecord['forkedFrom']>['childBoundary']
): void {
  const record = draft.records.get(sessionId)
  if (
    !record ||
    record.lease.runtimeFence !== fence ||
    record.rewind?.operationId !== rewind.operationId ||
    (rewind.contextClearOperationId !== undefined &&
      record.providerContextBoundary?.operationId !== rewind.contextClearOperationId)
  ) {
    throw new Error('agent_session_rewind:stale-context')
  }
  const {
    retained: _retained,
    hydrationVerified: _hydrationVerified,
    providerRevert: _providerRevert,
    emptiesThread,
    ...current
  } = rewind
  if (current.providerFork) {
    const { coverage: _coverage, ...fork } = current.providerFork
    current.providerFork = fork
  }
  const {
    providerHandlePool: _clearedPool,
    providerHandoff: _clearedHandoff,
    pendingProviderSwitch: _clearedPending,
    providerSwitchedAt: _clearedSwitchedAt,
    providerSwitchedAtFence: _clearedSwitchedFence,
    ...rewoundBase
  } = withoutAgentSessionInstructionsKey(
    cancel ? cancelAgentSessionUsageLimitContinue(record, cancel) : record
  )
  draft.records.set(sessionId, {
    // The rewound context may predate the instructions update and any pooled handles from other providers.
    ...rewoundBase,
    ...(childBoundary && record.forkedFrom
      ? { forkedFrom: { ...record.forkedFrom, childBoundary } }
      : {}),
    providerHandleChain: rewindProviderChain(record, rewind, fence),
    // The thread is empty again, and what went ahead of its first message has to go ahead of the next one.
    ...(emptiesThread
      ? {
          providerHandoff: {
            fromProvider: record.provider,
            toProvider: record.provider,
            switchedAt: Date.now(),
            mode: 'folded' as const,
            contextRequired: true as const
          }
        }
      : {}),
    rewind: {
      ...current,
      phase: 'completed',
      epoch: cursor.epoch,
      ...(rewind.contextClearOperationId ? { sequence: cursor.sequence } : {})
    }
  })
  settleAgentSessionOperationInto(draft, {
    callerKey: rewind.callerKey,
    operationId: rewind.operationId,
    outcome: {
      status: 'succeeded',
      sessionId,
      rewind: {
        itemId: rewind.itemId,
        epoch: cursor.epoch,
        ...(rewind.contextClearOperationId ? { sequence: cursor.sequence } : {})
      }
    }
  })
}
