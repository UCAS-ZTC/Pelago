// Pure immutable CRUD builders for Pelago Model Fabric cross-provider Route Groups.
import {
  MODEL_FABRIC_MAX_ROUTE_GROUPS,
  ModelFabricRouteGroupSchema,
  type ModelFabricRouteGroup,
  type ModelFabricUpsertRouteGroupInput
} from '../../shared/model-fabric/model-fabric-routing-schemas'
import type {
  ModelFabricLearnedAuthMode,
  ModelFabricModelEntry,
  ModelFabricProtocol,
  ModelFabricProvider,
  ModelFabricUpsertProviderInput
} from '../../shared/model-fabric/model-fabric-schemas'
import type { SecretAtRestProtection } from '../../shared/secure-storage/secret-at-rest-protection'
import type { RecordProbedModelVisionResult } from './model-fabric-model-vision-mutation'

export type { RecordProbedModelVisionResult }

export type ActiveKeySecret = { keyId: string; label: string; secret: string }

export type ProvidersListSnapshot = {
  providers: ModelFabricProvider[]
  routeGroups: ModelFabricRouteGroup[]
  recoveredFromBackup: boolean
  recoveryReason?: string
}

export type ModelFabricProviderStore = {
  readonly filePath: string
  listProviders: () => Promise<ProvidersListSnapshot>
  getProvider: (providerId: string) => Promise<ModelFabricProvider | null>
  getRouteGroup: (groupId: string) => Promise<ModelFabricRouteGroup | null>
  hasAnyEnabledProvider: () => Promise<boolean>
  upsertProvider: (input: ModelFabricUpsertProviderInput) => Promise<ModelFabricProvider>
  deleteProvider: (providerId: string) => Promise<boolean>
  upsertRouteGroup: (input: ModelFabricUpsertRouteGroupInput) => Promise<ModelFabricRouteGroup>
  deleteRouteGroup: (groupId: string) => Promise<boolean>
  addProviderKey: (
    providerId: string,
    input: { label: string; secret: string; enabled?: boolean }
  ) => Promise<ModelFabricProvider>
  updateProviderKey: (
    providerId: string,
    keyId: string,
    patch: { label?: string; secret?: string; enabled?: boolean }
  ) => Promise<ModelFabricProvider>
  reorderProviderKeys: (
    providerId: string,
    orderedKeyIds: readonly string[]
  ) => Promise<ModelFabricProvider>
  removeProviderKey: (providerId: string, keyId: string) => Promise<ModelFabricProvider>
  recordLearnedAuthHeader: (
    providerId: string,
    mode: ModelFabricLearnedAuthMode,
    expected?: { baseUrl?: string; protocol?: ModelFabricProtocol }
  ) => Promise<void>
  replaceProviderModels: (
    providerId: string,
    models: readonly ModelFabricModelEntry[],
    syncedAt?: number
  ) => Promise<ModelFabricProvider>
  recordProbedModelVision?: (
    providerId: string,
    modelId: string,
    supportsVision: boolean
  ) => Promise<RecordProbedModelVisionResult>
  resolveActiveKeySecrets: (providerId: string) => Promise<ActiveKeySecret[]>
  listAllVaultSecrets?: () => Promise<string[]>
  protectionStatus: () => Promise<SecretAtRestProtection | null>
}

export function buildUpsertedRouteGroupList(
  routeGroups: readonly ModelFabricRouteGroup[],
  providers: readonly ModelFabricProvider[],
  input: ModelFabricUpsertRouteGroupInput,
  now: number = Date.now()
): { next: ModelFabricRouteGroup[]; record: ModelFabricRouteGroup } {
  const existingIdx = routeGroups.findIndex((g) => g.id === input.id)
  const existing = existingIdx !== -1 ? routeGroups[existingIdx]! : null
  if (!existing && routeGroups.length >= MODEL_FABRIC_MAX_ROUTE_GROUPS) {
    throw new Error(`At most ${MODEL_FABRIC_MAX_ROUTE_GROUPS} route groups are supported.`)
  }
  const providerIds = new Set(providers.map((p) => p.id))
  for (const target of input.targets) {
    if (!providerIds.has(target.providerId)) {
      throw new Error(`Route group target provider "${target.providerId}" was not found.`)
    }
  }
  const candidate: ModelFabricRouteGroup = {
    id: input.id,
    label: input.label.trim(),
    strategy: input.strategy,
    ...(input.cacheAffinity === null
      ? {}
      : input.cacheAffinity !== undefined
        ? { cacheAffinity: input.cacheAffinity }
        : existing?.cacheAffinity !== undefined
          ? { cacheAffinity: existing.cacheAffinity }
          : {}),
    targets: input.targets.map((t) => ({
      providerId: t.providerId,
      modelId: t.modelId.trim(),
      ...(t.enabled !== undefined ? { enabled: t.enabled } : {})
    })),
    enabled: input.enabled ?? existing?.enabled ?? true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  }
  const checked = ModelFabricRouteGroupSchema.safeParse(candidate)
  if (!checked.success) {
    throw new Error(checked.error.issues[0]?.message ?? 'Invalid route group configuration.')
  }
  const next = [...routeGroups]
  if (existingIdx !== -1) {
    next[existingIdx] = checked.data
  } else {
    next.push(checked.data)
  }
  return { next, record: checked.data }
}

/** Removes any route-group targets pointing at `deletedProviderId`; removes groups left with 0 targets. */
export function pruneDeletedProviderFromRouteGroups(
  routeGroups: readonly ModelFabricRouteGroup[],
  deletedProviderId: string,
  now: number = Date.now()
): ModelFabricRouteGroup[] {
  const out: ModelFabricRouteGroup[] = []
  for (const group of routeGroups) {
    const kept = group.targets.filter((t) => t.providerId !== deletedProviderId)
    if (kept.length === 0) {
      continue
    }
    out.push(
      kept.length === group.targets.length ? group : { ...group, targets: kept, updatedAt: now }
    )
  }
  return out
}
