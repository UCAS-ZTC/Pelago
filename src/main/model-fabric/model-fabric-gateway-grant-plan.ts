// Resolves single-provider or Route-Group grant plans and launch metadata for Model Fabric gateway & in-process paths.
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import {
  isRouteGroupSelection,
  resolveEffectiveCacheAffinity,
  type ModelFabricCacheAffinityMode,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-routing-schemas'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { ActiveKeySecret, ModelFabricProviderStore } from './model-fabric-provider-store'

export type GatewayGrantTarget = {
  provider: ModelFabricProvider
  modelId: string
  keys: readonly ActiveKeySecret[]
}

export type ResolvedGrantPlan =
  | {
      kind: 'single'
      scopeId: string
      affinityMode: ModelFabricCacheAffinityMode
      target: GatewayGrantTarget
      allSecrets: string[]
    }
  | {
      kind: 'group'
      scopeId: string
      group: ModelFabricRouteGroup
      affinityMode: ModelFabricCacheAffinityMode
      targets: GatewayGrantTarget[]
      allSecrets: string[]
    }
  | { kind: 'error'; status: number; message: string; code: 'no_active_keys' | 'provider_unavailable' }

/** Loads enabled provider(s) & active key secrets for either a direct provider or a Route Group. */
export async function resolveGatewayGrantPlan(
  store: ModelFabricProviderStore,
  grant: { providerId: string; modelId: string }
): Promise<ResolvedGrantPlan> {
  if (!isRouteGroupSelection(grant)) {
    const provider = await store.getProvider(grant.providerId)
    if (!provider || !provider.enabled) {
      return {
        kind: 'error',
        status: 503,
        message: `Provider "${grant.providerId}" is disabled.`,
        code: 'provider_unavailable'
      }
    }
    const modelLower = grant.modelId.trim().toLowerCase()
    const modelEntry = provider.models.find((m) => m.id.trim().toLowerCase() === modelLower)
    if (modelEntry && modelEntry.enabled === false) {
      return {
        kind: 'error',
        status: 503,
        message: `Model "${grant.modelId}" is disabled.`,
        code: 'provider_unavailable'
      }
    }
    const keys = await store.resolveActiveKeySecrets(provider.id)
    if (provider.authHeaderMode !== 'none' && keys.length === 0) {
      return {
        kind: 'error',
        status: 503,
        message: `Provider "${provider.label}" has no active API keys.`,
        code: 'no_active_keys'
      }
    }
    return {
      kind: 'single',
      scopeId: provider.id,
      affinityMode: resolveEffectiveCacheAffinity(provider.keyStrategy, provider.cacheAffinity),
      target: { provider, modelId: grant.modelId, keys },
      allSecrets: keys.map((k) => k.secret)
    }
  }

  const snapshot = await store.listProviders()
  const group = snapshot.routeGroups.find((g) => g.id === grant.modelId)
  if (!group || !group.enabled) {
    return {
      kind: 'error',
      status: 503,
      message: `Route group "${grant.modelId}" is disabled.`,
      code: 'provider_unavailable'
    }
  }
  const byId = new Map(snapshot.providers.map((p) => [p.id, p]))
  const keysByProvider = new Map<string, ActiveKeySecret[]>()
  const targets: GatewayGrantTarget[] = []
  const allSecrets: string[] = []
  for (const t of group.targets) {
    if (t.enabled === false) {
      continue
    }
    const provider = byId.get(t.providerId)
    if (!provider || !provider.enabled) {
      continue
    }
    const targetModelLower = t.modelId.trim().toLowerCase()
    const targetModelEntry = provider.models.find(
      (m) => m.id.trim().toLowerCase() === targetModelLower
    )
    if (targetModelEntry && targetModelEntry.enabled === false) {
      continue
    }
    let keys = keysByProvider.get(provider.id)
    if (!keys) {
      keys = await store.resolveActiveKeySecrets(provider.id)
      keysByProvider.set(provider.id, keys)
      for (const k of keys) {
        allSecrets.push(k.secret)
      }
    }
    if (provider.authHeaderMode !== 'none' && keys.length === 0) {
      continue
    }
    targets.push({ provider, modelId: t.modelId, keys })
  }
  if (targets.length === 0) {
    return {
      kind: 'error',
      status: 503,
      message: `Route group "${group.label}" has no enabled targets with active API keys.`,
      code: 'no_active_keys'
    }
  }
  return {
    kind: 'group',
    scopeId: `group:${group.id}`,
    group,
    affinityMode: resolveEffectiveCacheAffinity(group.strategy, group.cacheAffinity),
    targets,
    allSecrets
  }
}

export function singleProtocolOrNull(
  plan: Exclude<ResolvedGrantPlan, { kind: 'error' }>
): ModelFabricProtocol | null {
  return plan.kind === 'single' ? plan.target.provider.protocol : null
}

export function extractGrantPlanLaunchMeta(plan: Exclude<ResolvedGrantPlan, { kind: 'error' }>): {
  primaryTarget: GatewayGrantTarget
  memberProviderIds?: ReadonlySet<string>
  tier?: PelagoRoutableTier
} {
  if (plan.kind === 'group') {
    return {
      primaryTarget: plan.targets[0]!,
      memberProviderIds: new Set(plan.targets.map((t) => t.provider.id))
    }
  }
  const meta = plan.target.provider.models.find(
    (m) => m.id.toLowerCase() === plan.target.modelId.toLowerCase()
  )
  return {
    primaryTarget: plan.target,
    tier: meta?.tier && meta.tier !== 'excluded' ? meta.tier : undefined
  }
}
