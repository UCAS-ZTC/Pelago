// Commit a staged or immediate in-chat harness switch once the outgoing harness owes no work.

import { isAgentSessionProviderSwitchReleased } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { nextAgentSessionFence } from '../../../../shared/agent-session/lifecycle/leases/agent-session-next-fence'
import type {
  PelagoRoutingSource,
  PelagoRoutingTier
} from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'
import { resettleOpenStructuredAgentSessionConversation } from '../host/structured-agent-session-conversation-open'
import type { StructuredAgentSessionHostSession } from '../host/structured-agent-session-host-types'
import { revokeHostModelFabricSessionFence } from '../../../model-fabric/model-fabric-runtime-service'
import {
  formatSwitchModelLabel,
  isRecordModelFabricActive,
  resolveSwitchModelFabricFlags,
  syncSessionParamsFence
} from './structured-agent-session-model-fabric-switch'
import {
  commitPendingSameProviderSwitch,
  hostSupportsTargetAgent,
  sessionOwesWorkForProviderSwitch,
  tryEvictSessionChild,
  type ProviderSwitchHostContext
} from './structured-agent-session-provider-switch-readiness'
export {
  hostSupportsTargetAgent,
  sessionOwesWorkForProviderSwitch,
  type ProviderSwitchHostContext
} from './structured-agent-session-provider-switch-readiness'
import {
  canRestorePreviousProviderHandleChain,
  isProviderHandoffBoundaryIntact
} from '../../../runtime/agent-session/records/agent-session-record-provider-switch'
import { holdProviderSwitchQueuedTurns } from '../delivery/structured-agent-session-queued-pause'
import { extractRoutingMetadata } from './pelago-provider-handoff-enrichment'
import {
  appendHarnessSwitchDivider,
  buildProviderSwitchHandoff,
  ensureCommittedProviderSwitchDivider,
  hasConversationHistorySinceClear
} from './structured-agent-session-provider-handoff'

type CommitTarget = {
  provider: StructuredAgentId
  accountHome: AgentSessionAccountHome
  options?: Record<string, string>
  permissionMode?: string
  resumePooledHandle?: boolean
  routingSource?: PelagoRoutingSource
  routingReason?: string
  tier?: PelagoRoutingTier
  modelFabric?: ModelFabricSelectionRef | null
  outgoingModelFabricActive?: boolean
}

export async function commitProviderSwitchOnRecord(
  context: ProviderSwitchHostContext,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  record: AgentSessionRecord,
  target: CommitTarget
): Promise<AgentSessionRecord> {
  const now = context.now()
  const hasHistory = await hasConversationHistorySinceClear(
    session.journal,
    record.lease.runtimeFence
  )
  const previousHandoff = isProviderHandoffBoundaryIntact(record)
    ? record.providerHandoff
    : undefined
  const fromProvider = previousHandoff?.fromProvider ?? record.provider
  const fromModel = previousHandoff
    ? previousHandoff.fromModel
    : formatSwitchModelLabel(record.modelFabric, record.options)
  const { outgoingFabricActive, incomingFabricActive } = resolveSwitchModelFabricFlags(
    context.deps,
    sessionId,
    record,
    target
  )
  const restorePrevious =
    !outgoingFabricActive &&
    !incomingFabricActive &&
    canRestorePreviousProviderHandleChain(record, target.provider, target.accountHome)
  const hadDividerId = previousHandoff?.dividerItemId
  const dividerItemId =
    hasHistory && fromProvider !== target.provider
      ? (hadDividerId ?? `harness-switch:${session.journal.cursor().sequence}`)
      : undefined
  const switchBoundaryOperationId = `switch:${now}:${nextAgentSessionFence(record.lease)}:${target.provider}`
  const routing = extractRoutingMetadata(target)
  const baseHandoff =
    hasHistory && !restorePrevious && target.provider !== 'pelago-direct'
      ? {
          ...buildProviderSwitchHandoff({
            record,
            previousHandoff,
            fromProvider,
            targetProvider: target.provider,
            dividerItemId,
            switchBoundaryOperationId,
            now
          }),
          mode: 'excerpt' as const,
          ...(fromModel ? { fromModel } : {}),
          ...routing
        }
      : undefined
  const heldQueuedTurns = await holdProviderSwitchQueuedTurns(
    session.journal,
    record.lease.runtimeFence
  )
  const switchedAtPosition = session.journal.physicalCursor()
  const updated = await context.deps.store.updateRecord(sessionId, {
    kind: 'commit-provider-switch',
    commit: {
      provider: target.provider,
      accountHome: target.accountHome,
      options: target.options,
      modelFabric: target.modelFabric,
      ...(outgoingFabricActive ? { outgoingModelFabricActive: true } : {}),
      ...(incomingFabricActive ? { incomingModelFabricActive: true } : {}),
      permissionMode: target.permissionMode,
      handoff: baseHandoff,
      ...(restorePrevious
        ? { restorePrevious: true }
        : {
            switchBoundaryOperationId,
            ...(target.resumePooledHandle ? { restorePooledHandle: true } : {})
          }),
      switchedAtPosition,
      now
    }
  })
  revokeHostModelFabricSessionFence(sessionId, record.lease.runtimeFence)
  syncSessionParamsFence(context.deps.store, session, sessionId, updated.lease.runtimeFence)
  let publishedJournal = heldQueuedTurns
  if (hasHistory && dividerItemId) {
    await appendHarnessSwitchDivider(session.journal, {
      dividerItemId,
      fromProvider,
      fromModel,
      toProvider: target.provider,
      toModel: formatSwitchModelLabel(target.modelFabric, target.options),
      ...routing,
      handoffMode: updated.providerHandoff?.mode,
      fence: updated.lease.runtimeFence
    })
    publishedJournal = true
  } else if (hadDividerId && fromProvider === target.provider) {
    await session.journal.appendTombstone(
      { provider: 'orca', clientMessageId: hadDividerId },
      { fence: updated.lease.runtimeFence }
    )
    publishedJournal = true
  }
  if (publishedJournal) {
    context.publish(sessionId, session.journal)
  }
  context.publishWorkChanged(sessionId)
  context.publishStatus?.(sessionId)
  return updated
}

/** Applies a staged pendingProviderSwitch once the previous harness's turn has finished. */
export async function commitPendingStructuredAgentSessionProviderSwitch(
  context: ProviderSwitchHostContext,
  sessionId: string,
  options?: { reconcile?: boolean }
): Promise<boolean> {
  let record = context.deps.store.getRecord(sessionId)
  const session = context.sessions.get(sessionId)
  if (record && session && (await ensureCommittedProviderSwitchDivider(session.journal, record))) {
    context.publish(sessionId, session.journal)
  }
  if (!record?.pendingProviderSwitch || !session) {
    return false
  }
  // Unreleased, a switch staged by an earlier build is dropped and the chat stays on its agent.
  if (
    !isAgentSessionProviderSwitchReleased() ||
    !hostSupportsTargetAgent(context.deps, record, record.pendingProviderSwitch.provider)
  ) {
    await context.deps.store.updateRecord(sessionId, {
      kind: 'clear-pending-provider-switch',
      now: context.now()
    })
    context.publishWorkChanged(sessionId)
    return false
  }
  // After a crash during a running turn, reconcile the dead live lease and resettle interrupted
  // sends before checking whether work is still owed so the staged switch can commit cleanly.
  if (
    options?.reconcile &&
    !session.child &&
    record.lease.unreconciled &&
    context.reconcileLeases
  ) {
    await context.reconcileLeases(sessionId)
    await resettleOpenStructuredAgentSessionConversation(context.deps, sessionId, session)
    record = context.deps.store.getRecord(sessionId)
    if (!record?.pendingProviderSwitch) {
      return false
    }
  }
  if (await sessionOwesWorkForProviderSwitch(context, sessionId, session)) {
    return false
  }
  const preEvictFabric = isRecordModelFabricActive(context.deps, sessionId, record)
  if (session.child && !(await tryEvictSessionChild(context, sessionId))) {
    return false
  }
  const latest = context.deps.store.getRecord(sessionId)
  const pending = latest?.pendingProviderSwitch
  if (
    !latest ||
    !pending ||
    latest.rewind?.phase === 'prepared' ||
    latest.rewind?.phase === 'provider-succeeded' ||
    session.child !== null ||
    latest.lease.ownerProcess !== null ||
    latest.lease.claimStatus !== 'released' ||
    (await sessionOwesWorkForProviderSwitch(context, sessionId, session))
  ) {
    return false
  }
  const effectivePreEvictFabric = Boolean(preEvictFabric || pending.outgoingModelFabricActive)
  if (
    pending.provider === latest.provider &&
    (pending.replaceOptions || pending.forceRestart || pending.modelFabric !== undefined)
  ) {
    await commitPendingSameProviderSwitch(
      context,
      sessionId,
      session,
      latest,
      pending,
      effectivePreEvictFabric
    )
    // Same-provider switches do not hold queued turns, so let delivery continue immediately.
    return false
  }
  await commitProviderSwitchOnRecord(context, sessionId, session, latest, {
    provider: pending.provider,
    accountHome: pending.accountHome,
    options: pending.options,
    modelFabric: pending.modelFabric,
    ...(effectivePreEvictFabric ? { outgoingModelFabricActive: true } : {}),
    permissionMode: pending.permissionMode,
    resumePooledHandle: pending.resumePooledHandle,
    routingSource: pending.routingSource,
    routingReason: pending.routingReason,
    tier: pending.tier
  })
  return true
}

export { createHostProviderSwitchHooks } from './structured-agent-session-provider-switch-hooks'
