import { agentSessionRefusalError } from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import { nextAgentSessionFence } from '../../../../shared/agent-session/lifecycle/leases/agent-session-next-fence'
import {
  agentSessionAccountHomesEqual,
  type AgentSessionAccountHome
} from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import {
  decodePersistedAgentSessionProviderHandleChain,
  encodePersistedAgentSessionProviderHandleChain,
  type StructuredAgentId
} from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type {
  AgentSessionJournalPosition,
  AgentSessionPendingProviderSwitch,
  AgentSessionProviderHandoff
} from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import {
  isDeltaResumeHandleStillActive,
  isPooledHandleInvalidatedByClear,
  takeMatchingPooledProviderHandle,
  upsertPooledProviderHandle
} from '../../../../shared/agent-session/lifecycle/provider-switch/pelago-provider-handle-pool'
import { withoutAgentSessionInstructionsKey } from './agent-session-instructions-receipt'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'
export {
  commitAgentSessionSameProviderSwitch,
  type AgentSessionSameProviderSwitchCommit
} from './agent-session-record-same-provider-switch'

export type AgentSessionProviderSwitchCommit = {
  provider: StructuredAgentId
  accountHome: AgentSessionAccountHome
  options?: Record<string, string>
  modelFabric?: ModelFabricSelectionRef | null
  /** True when outgoing session ran via inherited `bot.modelFabric` (blocks native handle pooling/restore). */
  outgoingModelFabricActive?: boolean
  /** True when incoming target inherits `bot.modelFabric` (blocks native handle restore). */
  incomingModelFabricActive?: boolean
  permissionMode?: string
  handoff?: AgentSessionProviderHandoff
  /** Restore the original provider's native handle chain when switching back before sending. */
  restorePrevious?: boolean
  /** Attempt warm Tier 1 Delta Resume from `providerHandlePool` when available. */
  restorePooledHandle?: boolean
  /** Operation ID for the fresh provider context boundary minted on a non-restore switch. */
  switchBoundaryOperationId?: string
  /** Journal cursor at commit time; cards queued earlier drop outgoing-provider options. */
  switchedAtPosition?: AgentSessionJournalPosition
  now: number
}

/** True when a prior switch handoff has not been superseded by an intervening `/clear` (e.g. on an older build). */
export function isProviderHandoffBoundaryIntact(
  record: Pick<AgentSessionRecord, 'providerContextBoundary' | 'providerHandoff'>
): boolean {
  const handoff = record.providerHandoff
  if (!handoff) {
    return false
  }
  const boundary = record.providerContextBoundary
  if (handoff.switchBoundaryOperationId) {
    return boundary?.operationId === handoff.switchBoundaryOperationId
  }
  return !(boundary && boundary.clearedAt > handoff.switchedAt)
}

export function canRestorePreviousProviderHandleChain(
  record: Pick<
    AgentSessionRecord,
    'providerContextBoundary' | 'providerHandoff' | 'providerHandleChain'
  >,
  targetProvider: StructuredAgentId,
  targetAccountHome: AgentSessionAccountHome
): boolean {
  const handoff = record.providerHandoff
  const hasActiveUnconsumedDelta =
    handoff?.mode === 'delta' && isDeltaResumeHandleStillActive(record.providerHandleChain, handoff)
  if (
    !handoff ||
    handoff.fromProvider !== targetProvider ||
    handoff.previousHandleChain === undefined ||
    (record.providerHandleChain.length > 0 && !hasActiveUnconsumedDelta) ||
    !isProviderHandoffBoundaryIntact(record)
  ) {
    return false
  }
  return (
    !handoff.previousAccountHome ||
    agentSessionAccountHomesEqual(handoff.previousAccountHome, targetAccountHome)
  )
}

export function stageAgentSessionPendingProviderSwitch(
  record: AgentSessionRecord,
  pending: AgentSessionPendingProviderSwitch,
  now: number
): AgentSessionRecord {
  return {
    ...record,
    pendingProviderSwitch: pending,
    updatedAt: now
  }
}

export function clearAgentSessionPendingProviderSwitch(
  record: AgentSessionRecord,
  now: number
): AgentSessionRecord {
  if (!record.pendingProviderSwitch) {
    return record
  }
  const { pendingProviderSwitch: _cleared, ...rest } = record
  return { ...rest, updatedAt: now }
}

/** Commits a harness switch once no live provider process owns the record. */
export function commitAgentSessionProviderSwitch(
  record: AgentSessionRecord,
  commit: AgentSessionProviderSwitchCommit
): AgentSessionRecord {
  if (record.lease.ownerProcess !== null || record.lease.claimStatus !== 'released') {
    throw agentSessionRefusalError('agent_session_ownership_unknown', { reason: 'leaseMoved' })
  }
  const {
    pendingProviderSwitch: _pending,
    providerHandoff: previousHandoff,
    providerHandlePool: previousPool,
    providerContextBoundary: _previousBoundary,
    launchedAccount: _launchedAccount,
    acquiredAccount: _acquiredAccount,
    launchArgs: _launchArgs,
    options: _previousOptions,
    modelFabric: _previousModelFabric,
    permissionMode: _previousPermissionMode,
    ...kept
  } = withoutAgentSessionInstructionsKey(record)
  const cleanOptions =
    commit.options && Object.keys(commit.options).length > 0 ? { ...commit.options } : undefined
  const modelFabricField =
    commit.modelFabric === undefined ? {} : { modelFabric: commit.modelFabric }
  const outgoingFabric = Boolean(record.modelFabric) || Boolean(commit.outgoingModelFabricActive)
  const allowHandleReuse =
    !outgoingFabric && !commit.modelFabric && !commit.incomingModelFabricActive
  const switchedAtField = commit.switchedAtPosition
    ? { providerSwitchedAt: commit.switchedAtPosition }
    : record.providerSwitchedAt
      ? { providerSwitchedAt: record.providerSwitchedAt }
      : {}
  const nextFence = nextAgentSessionFence(record.lease)
  const nextLease = { ...record.lease, runtimeFence: nextFence, provenHandleLinkId: null }
  const intactPool = (previousPool ?? []).filter(
    (entry) => !isPooledHandleInvalidatedByClear(entry, record.providerContextBoundary)
  )
  const outgoingUnconsumed = previousHandoff?.contextRequired === true
  const outgoingSyncedAt =
    outgoingUnconsumed &&
    previousHandoff.mode === 'delta' &&
    typeof previousHandoff.deltaAfterSequence === 'number' &&
    commit.switchedAtPosition
      ? { epoch: commit.switchedAtPosition.epoch, sequence: previousHandoff.deltaAfterSequence }
      : !outgoingUnconsumed
        ? commit.switchedAtPosition
        : undefined
  const poolWithOutgoing =
    !outgoingFabric &&
    record.provider !== commit.provider &&
    record.providerHandleChain.length > 0 &&
    outgoingSyncedAt
      ? upsertPooledProviderHandle(intactPool, {
          provider: record.provider,
          accountHome: record.accountHome,
          handleChain: encodePersistedAgentSessionProviderHandleChain(record.providerHandleChain),
          ...(record.providerContextBoundary
            ? { contextBoundary: record.providerContextBoundary }
            : {}),
          lastSyncedAt: outgoingSyncedAt,
          ...(record.launchDirectory ? { launchDirectory: record.launchDirectory } : {}),
          savedAt: commit.now
        })
      : intactPool
  const poolField = (pool: typeof poolWithOutgoing) =>
    pool.length > 0 ? { providerHandlePool: pool } : {}

  if (
    allowHandleReuse &&
    commit.restorePrevious &&
    previousHandoff &&
    canRestorePreviousProviderHandleChain(record, commit.provider, commit.accountHome)
  ) {
    const restoredChain = previousHandoff.previousHandleChain
      ? (decodePersistedAgentSessionProviderHandleChain(previousHandoff.previousHandleChain) ?? [])
      : []
    const restoredBoundary = previousHandoff.previousContextBoundary
    const withoutRestored = poolWithOutgoing.filter((entry) => entry.provider !== commit.provider)
    return {
      ...kept,
      ...switchedAtField,
      ...poolField(withoutRestored),
      providerSwitchedAtFence: nextFence,
      provider: commit.provider,
      accountHome: commit.accountHome,
      providerHandleChain: restoredChain,
      ...(restoredBoundary ? { providerContextBoundary: restoredBoundary } : {}),
      lease: nextLease,
      ...(cleanOptions ? { options: cleanOptions } : {}),
      ...modelFabricField,
      ...(commit.permissionMode ? { permissionMode: commit.permissionMode } : {}),
      updatedAt: commit.now
    }
  }
  if (allowHandleReuse && commit.restorePooledHandle && commit.switchedAtPosition) {
    const pooled = takeMatchingPooledProviderHandle(poolWithOutgoing, {
      provider: commit.provider,
      accountHome: commit.accountHome,
      launchDirectory: record.launchDirectory,
      epoch: commit.switchedAtPosition.epoch,
      activeBoundary: record.providerContextBoundary
    })
    const headLinkId = pooled?.decodedChain.at(-1)?.linkId
    if (pooled && headLinkId) {
      let deltaHandoff: AgentSessionProviderHandoff | undefined
      if (commit.handoff) {
        const { switchBoundaryOperationId: _dropOpId, ...baseHandoff } = commit.handoff
        deltaHandoff = {
          ...baseHandoff,
          ...(pooled.matched.contextBoundary
            ? { switchBoundaryOperationId: pooled.matched.contextBoundary.operationId }
            : {}),
          mode: 'delta',
          deltaAfterSequence: pooled.matched.lastSyncedAt.sequence,
          deltaFromHandleLinkId: headLinkId
        }
      }
      return {
        ...kept,
        ...switchedAtField,
        ...poolField(pooled.remaining),
        providerSwitchedAtFence: nextFence,
        provider: commit.provider,
        accountHome: commit.accountHome,
        providerHandleChain: pooled.decodedChain,
        ...(pooled.matched.contextBoundary
          ? { providerContextBoundary: pooled.matched.contextBoundary }
          : {}),
        lease: nextLease,
        ...(cleanOptions ? { options: cleanOptions } : {}),
        ...modelFabricField,
        ...(commit.permissionMode ? { permissionMode: commit.permissionMode } : {}),
        ...(deltaHandoff ? { providerHandoff: deltaHandoff } : {}),
        updatedAt: commit.now
      }
    }
  }
  // Fresh boundary so switching back to a deterministic-ID provider (e.g. Claude) never collides.
  const nextBoundary = {
    operationId:
      commit.switchBoundaryOperationId ?? `switch:${commit.now}:${nextFence}:${commit.provider}`,
    afterFence: nextFence,
    clearedAt: commit.now
  }
  return {
    ...kept,
    ...switchedAtField,
    ...poolField(poolWithOutgoing),
    providerSwitchedAtFence: nextFence,
    provider: commit.provider,
    accountHome: commit.accountHome,
    providerHandleChain: [],
    providerContextBoundary: nextBoundary,
    lease: nextLease,
    ...(cleanOptions ? { options: cleanOptions } : {}),
    ...modelFabricField,
    ...(commit.permissionMode ? { permissionMode: commit.permissionMode } : {}),
    ...(commit.handoff ? { providerHandoff: commit.handoff } : {}),
    updatedAt: commit.now
  }
}

export function clearAgentSessionProviderHandoff(
  record: AgentSessionRecord,
  now: number
): AgentSessionRecord {
  if (!record.providerHandoff) {
    return record
  }
  const { providerHandoff: _cleared, ...rest } = record
  return { ...rest, updatedAt: now }
}
