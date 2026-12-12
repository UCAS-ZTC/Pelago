// Model Fabric active-state predicates & attach-param fence sync shared by provider switch modules.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { nextAgentSessionFence } from '../../../../shared/agent-session/lifecycle/leases/agent-session-next-fence'
import type {
  AgentSessionJournalPosition,
  AgentSessionProviderHandoff
} from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'
import { isProviderHandoffBoundaryIntact } from '../../../runtime/agent-session/records/agent-session-record-provider-switch'
import { attachParamsForRecord } from '../host/structured-agent-session-conversation-open'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { isSessionModelFabricManaged } from '../../../model-fabric/model-fabric-runtime-service'
import {
  buildProviderSwitchHandoff,
  hasConversationHistorySinceClear
} from './structured-agent-session-provider-handoff'

export function isRecordModelFabricActive(
  deps: Pick<StructuredAgentSessionHostDeps, 'isSessionModelFabricEnabled'>,
  sessionId: string,
  record: AgentSessionRecord
): boolean {
  return (
    Boolean(record.modelFabric) ||
    isSessionModelFabricManaged(sessionId) ||
    deps.isSessionModelFabricEnabled?.(record) === true
  )
}

export function isTargetModelFabricActive(
  deps: Pick<StructuredAgentSessionHostDeps, 'isSessionModelFabricEnabled'>,
  record: AgentSessionRecord,
  provider: StructuredAgentId,
  options: Record<string, string> | undefined,
  modelFabric: ModelFabricSelectionRef | null | undefined
): boolean {
  if (modelFabric === null) {
    return false
  }
  return (
    Boolean(modelFabric) ||
    deps.isSessionModelFabricEnabled?.({ ...record, provider, options, modelFabric }) === true
  )
}

export function resolveSwitchModelFabricFlags(
  deps: Pick<StructuredAgentSessionHostDeps, 'isSessionModelFabricEnabled'>,
  sessionId: string,
  record: AgentSessionRecord,
  target: {
    provider: StructuredAgentId
    options?: Record<string, string>
    modelFabric?: ModelFabricSelectionRef | null
    outgoingModelFabricActive?: boolean
  }
): { outgoingFabricActive: boolean; incomingFabricActive: boolean } {
  return {
    outgoingFabricActive:
      Boolean(target.outgoingModelFabricActive) ||
      isRecordModelFabricActive(deps, sessionId, record),
    incomingFabricActive: isTargetModelFabricActive(
      deps,
      record,
      target.provider,
      target.options,
      target.modelFabric
    )
  }
}

export function formatSwitchModelLabel(
  modelFabric: ModelFabricSelectionRef | null | undefined,
  options?: Readonly<Record<string, string>>
): string | undefined {
  return modelFabric ? `${modelFabric.providerId}/${modelFabric.modelId}` : options?.model
}

export function syncSessionParamsFence(
  store: Pick<StructuredAgentSessionHostDeps['store'], 'getConversation'>,
  session: StructuredAgentSessionHostSession,
  sessionId: string,
  runtimeFence: number
): void {
  const conversation = store.getConversation(sessionId)
  if (conversation) {
    session.params = attachParamsForRecord(conversation, {
      clientOperationId: session.params.envelope.clientOperationId,
      expectedRuntimeFence: runtimeFence
    })
  }
}

/** Builds a bounded conversation handoff when a same-CLI-harness Model Fabric switch isolates the native handle chain. */
export async function buildSameProviderFabricHandoff(
  session: StructuredAgentSessionHostSession,
  record: AgentSessionRecord,
  now: number
): Promise<{
  handoff?: AgentSessionProviderHandoff
  switchBoundaryOperationId?: string
  switchedAtPosition?: AgentSessionJournalPosition
}> {
  if (record.provider === 'pelago-direct') {
    return {}
  }
  const hasHistory = await hasConversationHistorySinceClear(
    session.journal,
    record.lease.runtimeFence
  )
  if (!hasHistory) {
    return {}
  }
  const nextFence = nextAgentSessionFence(record.lease)
  const switchBoundaryOperationId = `fabric:${now}:${nextFence}:${record.provider}`
  const previousHandoff = isProviderHandoffBoundaryIntact(record)
    ? record.providerHandoff
    : undefined
  const fromModel =
    previousHandoff?.fromModel ?? formatSwitchModelLabel(record.modelFabric, record.options)
  const handoff: AgentSessionProviderHandoff = {
    ...buildProviderSwitchHandoff({
      record,
      previousHandoff,
      fromProvider: previousHandoff?.fromProvider ?? record.provider,
      targetProvider: record.provider,
      dividerItemId: previousHandoff?.dividerItemId,
      switchBoundaryOperationId,
      now
    }),
    mode: 'excerpt',
    ...(fromModel ? { fromModel } : {})
  }
  return {
    handoff,
    switchBoundaryOperationId,
    switchedAtPosition: session.journal.physicalCursor()
  }
}
