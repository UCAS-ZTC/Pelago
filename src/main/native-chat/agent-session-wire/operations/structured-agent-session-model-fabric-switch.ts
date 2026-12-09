// Model Fabric active-state predicates & attach-param fence sync shared by provider switch modules.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'
import { attachParamsForRecord } from '../host/structured-agent-session-conversation-open'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { isSessionModelFabricManaged } from '../../../model-fabric/model-fabric-runtime-service'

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
