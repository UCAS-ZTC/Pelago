import type { AgentSessionConversationView } from '../../../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import type { AgentSessionModelOption } from '../../../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { AgentSessionImageInputSupport } from '../../../../shared/agent-session/options/protocol/agent-session-options-result'
import type { ModelFabricSelectionRef } from '../../../../shared/model-fabric/model-fabric-identifiers'
import type { StructuredAgentSessionLiveOptions } from './structured-agent-session-option-models'

function modelOptionId(ref: ModelFabricSelectionRef | null | undefined): string | undefined {
  return ref ? `${ref.providerId}/${ref.modelId}` : undefined
}

/** Derives tri-state `imageInput` for Pelago Direct options reads (live or at rest), leaving other agents untouched. */
export function resolveStructuredSessionOptionsImageInput(
  agent: string,
  models: readonly AgentSessionModelOption[],
  savedModel: string | undefined,
  currentModel: string | undefined,
  live: StructuredAgentSessionLiveOptions | null,
  record: Pick<AgentSessionConversationView, 'sessionId' | 'modelFabric'> | null | undefined,
  resolveSessionBotModelFabric?: (sessionId: string) => ModelFabricSelectionRef | null | undefined
): AgentSessionImageInputSupport | undefined {
  if (agent !== 'pelago-direct') {
    return live?.imageInput
  }
  const lookup = (id: string | undefined): AgentSessionImageInputSupport | undefined => {
    if (!id) {
      return undefined
    }
    const hit = models.find((row) => row.id === id)
    if (!hit || hit.supportsVision === undefined) {
      return undefined
    }
    return hit.supportsVision ? 'supported' : 'unsupported'
  }
  if (savedModel) {
    const savedSupport = lookup(savedModel)
    if (savedSupport) {
      return savedSupport
    }
    if (savedModel === live?.current.model && live.imageInput !== undefined) {
      return live.imageInput
    }
    return 'unknown'
  }
  if (live?.imageInput !== undefined) {
    return live.imageInput
  }
  const botFabric =
    record && record.modelFabric !== null
      ? resolveSessionBotModelFabric?.(record.sessionId)
      : undefined
  const effectiveModelId =
    modelOptionId(record?.modelFabric) ?? modelOptionId(botFabric) ?? currentModel
  return lookup(effectiveModelId) ?? 'unknown'
}
