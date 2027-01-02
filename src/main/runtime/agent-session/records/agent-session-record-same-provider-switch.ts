// Atomic same-provider switch commit (options replacement and/or session `modelFabric` isolation).
import { agentSessionRefusalError } from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import { nextAgentSessionFence } from '../../../../shared/agent-session/lifecycle/leases/agent-session-next-fence'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type {
  AgentSessionJournalPosition,
  AgentSessionProviderHandoff
} from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { decodePersistedAgentSessionProviderHandleChain } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { withLeftThread } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-left-threads'
import {
  modelFabricSelectionsEqual,
  type ModelFabricSelectionRef
} from '../../../../shared/model-fabric/model-fabric-identifiers'

export type AgentSessionSameProviderSwitchCommit = {
  options?: Record<string, string>
  replaceOptions: boolean
  modelFabric?: ModelFabricSelectionRef | null
  updateModelFabric: boolean
  /** Isolate handle chain & bump runtimeFence even when `record.modelFabric` stayed inherited (`undefined`). */
  forceIsolateHandle?: boolean
  handoff?: AgentSessionProviderHandoff
  switchBoundaryOperationId?: string
  switchedAtPosition?: AgentSessionJournalPosition
  /** The chat goes on in a new conversation of the same program; the one it leaves stays its own. */
  beginsAfresh?: true
  /** Back to the conversation that was left, when the new one never began. */
  returnsToPrevious?: true
  now: number
}

function returnToPreviousConversation(record: AgentSessionRecord, now: number): AgentSessionRecord {
  const { providerHandoff: handoff, leftProviderThreads: left, providerContextBoundary: _boundary, ...rest } = record
  const chain = handoff?.previousHandleChain
    ? decodePersistedAgentSessionProviderHandleChain(handoff.previousHandleChain)
    : null
  if (!handoff || !chain || record.providerHandleChain.length > 0) {
    throw new Error('agent_session_provider_handle_invalid')
  }
  const stillLeft = left?.filter(({ leftAt }) => leftAt !== handoff.switchedAt) ?? []
  return {
    ...rest,
    ...(stillLeft.length > 0 ? { leftProviderThreads: stillLeft } : {}),
    providerHandleChain: chain,
    ...(handoff.previousContextBoundary ? { providerContextBoundary: handoff.previousContextBoundary } : {}),
    lease: { ...record.lease, runtimeFence: nextAgentSessionFence(record.lease), provenHandleLinkId: null },
    updatedAt: now
  }
}

/** Atomically commits a same-provider options/modelFabric switch once no live process owns the record. */
export function commitAgentSessionSameProviderSwitch(
  record: AgentSessionRecord,
  commit: AgentSessionSameProviderSwitchCommit
): AgentSessionRecord {
  if (record.lease.ownerProcess !== null || record.lease.claimStatus !== 'released') {
    throw agentSessionRefusalError('agent_session_ownership_unknown', { reason: 'leaseMoved' })
  }
  if (commit.returnsToPrevious) {
    return returnToPreviousConversation(record, commit.now)
  }
  const {
    pendingProviderSwitch: _pending,
    modelFabric: prevFabric,
    options: _prevOpts,
    ...rest
  } = record
  const nextFabric = commit.updateModelFabric ? commit.modelFabric : prevFabric
  const fabricChanged = !modelFabricSelectionsEqual(prevFabric, nextFabric)
  const nextOpts = commit.replaceOptions
    ? { ...commit.options }
    : { ...record.options, ...commit.options }
  const cleanOpts = Object.keys(nextOpts).length > 0 ? nextOpts : undefined
  const fabricField = nextFabric === undefined ? {} : { modelFabric: nextFabric }
  if (fabricChanged || commit.forceIsolateHandle) {
    const { providerHandoff: _staleHandoff, ...isolatedRest } = rest
    const nextFence = nextAgentSessionFence(record.lease)
    return {
      ...isolatedRest,
      ...(commit.beginsAfresh ? withLeftThread(record, commit.now) : {}),
      ...fabricField,
      ...(cleanOpts ? { options: cleanOpts } : {}),
      providerHandleChain: [],
      providerContextBoundary: {
        operationId:
          commit.switchBoundaryOperationId ??
          `fabric:${commit.now}:${nextFence}:${record.provider}`,
        afterFence: nextFence,
        clearedAt: commit.now
      },
      ...(commit.switchedAtPosition ? { providerSwitchedAt: commit.switchedAtPosition } : {}),
      ...(commit.handoff ? { providerHandoff: commit.handoff } : {}),
      lease: { ...record.lease, runtimeFence: nextFence, provenHandleLinkId: null },
      updatedAt: commit.now
    }
  }
  return {
    ...rest,
    ...fabricField,
    ...(cleanOpts ? { options: cleanOpts } : {}),
    updatedAt: commit.now
  }
}
