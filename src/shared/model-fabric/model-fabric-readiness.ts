// Shared Model Fabric readiness predicates used across UI switchers, IDE readiness & default validation.
import type {
  ModelFabricProtocol,
  ModelFabricProvider,
  ModelFabricRouteGroup
} from './model-fabric-schemas'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from './model-fabric-schemas'
import type { ModelFabricSelectionRef } from './model-fabric-identifiers'
import { normalizePelagoDefaultModelFabric } from '../agent-launch/catalog/pelago-external-agent-policy'

export function isModelExplicitlyDisabledOnProvider(
  provider: ModelFabricProvider,
  modelId: string
): boolean {
  const lower = modelId.trim().toLowerCase()
  const entry = provider.models.find((m) => m.id.trim().toLowerCase() === lower)
  return Boolean(entry && entry.enabled === false)
}

export function isModelFabricProviderAuthReady(provider: ModelFabricProvider): boolean {
  if (!provider.enabled) {
    return false
  }
  return provider.authHeaderMode === 'none' || provider.keys.some((k) => k.enabled)
}

export function isModelFabricProviderRunnable(provider: ModelFabricProvider): boolean {
  if (!isModelFabricProviderAuthReady(provider)) {
    return false
  }
  return provider.models.some((m) => m.id.trim().length > 0 && m.enabled !== false)
}

export function isModelFabricRouteGroupRunnable(
  group: ModelFabricRouteGroup,
  providersById: ReadonlyMap<string, ModelFabricProvider>
): boolean {
  if (!group.enabled) {
    return false
  }
  return group.targets.some((target) => {
    if (target.enabled === false || target.modelId.trim().length === 0) {
      return false
    }
    const provider = providersById.get(target.providerId)
    return Boolean(
      provider &&
      isModelFabricProviderAuthReady(provider) &&
      !isModelExplicitlyDisabledOnProvider(provider, target.modelId)
    )
  })
}

export function resolveRouteGroupFirstReadyProtocol(
  group: ModelFabricRouteGroup,
  providers: readonly ModelFabricProvider[]
): ModelFabricProtocol {
  const byId = new Map(providers.map((p) => [p.id, p]))
  for (const target of group.targets) {
    if (target.enabled === false || target.modelId.trim().length === 0) {
      continue
    }
    const provider = byId.get(target.providerId)
    if (
      provider &&
      isModelFabricProviderAuthReady(provider) &&
      !isModelExplicitlyDisabledOnProvider(provider, target.modelId)
    ) {
      return provider.protocol
    }
  }
  return 'openai-chat'
}

export function isModelFabricSelectionRunnable(
  selection: ModelFabricSelectionRef | null | undefined,
  providers: readonly ModelFabricProvider[],
  routeGroups: readonly ModelFabricRouteGroup[]
): boolean {
  const normalized = normalizePelagoDefaultModelFabric(selection)
  if (!normalized) {
    return false
  }
  const byId = new Map(providers.map((p) => [p.id, p]))
  if (normalized.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    const group = routeGroups.find((g) => g.id === normalized.modelId)
    return Boolean(group && isModelFabricRouteGroupRunnable(group, byId))
  }
  const provider = byId.get(normalized.providerId)
  if (!provider || !isModelFabricProviderRunnable(provider)) {
    return false
  }
  const lower = normalized.modelId.toLowerCase()
  return provider.models.some((m) => m.id.trim().toLowerCase() === lower && m.enabled !== false)
}
