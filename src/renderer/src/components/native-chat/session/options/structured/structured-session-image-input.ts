import type { CatalogModel } from '../../../../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-types'
import type { AgentSessionImageInputSupport } from '../../../../../../../shared/agent-session/options/protocol/agent-session-options-result'
import type { ModelFabricSelectionRef } from '../../../../../../../shared/model-fabric/model-fabric-identifiers'
import type { SessionOptionDescriptor } from '../../../../../../../shared/native-chat/input/native-chat-session-options'

function formatFabricModelId(ref: ModelFabricSelectionRef | null | undefined): string | undefined {
  return ref ? `${ref.providerId}/${ref.modelId}` : undefined
}

/**
 * Resolves the effective model's tri-state image input capability in the renderer so switching
 * models clears or shows the pre-send warning immediately without waiting for the options reread.
 */
export function resolveStructuredSessionImageInput(args: {
  catalogModels: readonly CatalogModel[] | undefined
  overlayModelId?: string
  pendingSwitchModelFabric?: ModelFabricSelectionRef | null
  effectiveModelFabric?: ModelFabricSelectionRef | null
  modelOption?: SessionOptionDescriptor
  reportedImageInput?: AgentSessionImageInputSupport
}): AgentSessionImageInputSupport | undefined {
  const pendingFabricId = formatFabricModelId(args.pendingSwitchModelFabric)
  const effectiveFabricId = formatFabricModelId(args.effectiveModelFabric)
  const shownModelId =
    args.modelOption?.kind.type === 'select'
      ? (args.modelOption.fallbackModel ?? args.modelOption.kind.currentValue)
      : undefined
  const explicitShownModelId =
    shownModelId &&
    args.modelOption?.valueSource !== 'default' &&
    args.modelOption?.valueSource !== 'unknown'
      ? shownModelId
      : undefined
  const targetModelId =
    pendingFabricId ??
    args.overlayModelId ??
    explicitShownModelId ??
    effectiveFabricId ??
    shownModelId

  if (targetModelId && args.catalogModels && args.catalogModels.length > 0) {
    const matched = args.catalogModels.find((row) => row.id === targetModelId)
    if (matched) {
      if (matched.supportsVision === true) {
        return 'supported'
      }
      if (matched.supportsVision === false) {
        return 'unsupported'
      }
      return 'unknown'
    }
  }
  if (pendingFabricId || args.overlayModelId) {
    return 'unknown'
  }
  return args.reportedImageInput
}
