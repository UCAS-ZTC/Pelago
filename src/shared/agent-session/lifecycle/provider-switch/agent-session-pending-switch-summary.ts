// Summary projection and equality helpers for staged pending provider switches.
import { modelFabricSelectionsEqual } from '../../../model-fabric/model-fabric-identifiers'
import type {
  AgentSessionPendingProviderSwitch,
  AgentSessionPendingProviderSwitchSummary
} from './agent-session-provider-switch'

export function pendingProviderSwitchSummary(
  pending: AgentSessionPendingProviderSwitch | undefined
): AgentSessionPendingProviderSwitchSummary | undefined {
  if (!pending) {
    return undefined
  }
  return {
    agent: pending.provider,
    ...(pending.options?.model ? { model: pending.options.model } : {}),
    ...(pending.options?.effort ? { effort: pending.options.effort } : {}),
    ...(pending.options?.fastMode ? { fastMode: pending.options.fastMode } : {}),
    ...(pending.options?.serviceTier ? { serviceTier: pending.options.serviceTier } : {}),
    ...(pending.modelFabric !== undefined ? { modelFabric: pending.modelFabric } : {})
  }
}

export function agentSessionPendingProviderSwitchEqual(
  a: AgentSessionPendingProviderSwitchSummary | undefined,
  b: AgentSessionPendingProviderSwitchSummary | undefined
): boolean {
  if (a === b) {
    return true
  }
  if (!a || !b) {
    return false
  }
  return (
    a.agent === b.agent &&
    a.model === b.model &&
    a.effort === b.effort &&
    a.fastMode === b.fastMode &&
    a.serviceTier === b.serviceTier &&
    modelFabricSelectionsEqual(a.modelFabric, b.modelFabric)
  )
}
