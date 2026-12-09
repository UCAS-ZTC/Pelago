// Host status snapshot & bot-binding change helpers for Model Fabric runtime service.
import type { Bot } from '../../shared/bot-types'
import type { ModelFabricGatewayStatus } from '../../shared/model-fabric/model-fabric-schemas'
import type { SecretAtRestProtection } from '../../shared/secure-storage/secret-at-rest-protection'
import type { ProvidersListSnapshot } from './model-fabric-provider-store'
import { countBotsUsingModelFabric } from './model-fabric-usage-costing'

export function buildModelFabricGatewayStatus(
  listening: boolean,
  snapshot: ProvidersListSnapshot,
  configuredBots: readonly Bot[],
  protection: SecretAtRestProtection | null
): ModelFabricGatewayStatus {
  return {
    listening,
    enabledProviderCount: snapshot.providers.filter((p) => p.enabled).length,
    totalProviderCount: snapshot.providers.length,
    ...countBotsUsingModelFabric(configuredBots, snapshot.routeGroups),
    recoveredFromBackup: snapshot.recoveredFromBackup,
    ...(snapshot.recoveryReason ? { recoveryReason: snapshot.recoveryReason } : {}),
    keyVaultProtection: protection
  }
}

export function didBotModelFabricBindingChange(prev: Bot, next: Bot): boolean {
  return (
    next.agent !== prev.agent ||
    next.modelFabric?.providerId !== prev.modelFabric?.providerId ||
    next.modelFabric?.modelId !== prev.modelFabric?.modelId
  )
}
