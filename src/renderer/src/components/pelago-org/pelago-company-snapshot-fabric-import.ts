// Zero-key Model Fabric provider & Route Group snapshot importers for `.pelago.json`.
import {
  upsertModelFabricProvider,
  upsertModelFabricRouteGroup
} from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import type { ModelFabricProvider } from '../../../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../../../shared/model-fabric/model-fabric-url-normalization'
import {
  inspectSnapshotProviderOriginReset,
  type SnapshotLiveModelFabricProviderSummary
} from '../../../../shared/ztc-bots/pelago-company-snapshot-diff-v2'
import type {
  PelagoSnapshotImportMode,
  PelagoSnapshotModelFabricProvider,
  PelagoSnapshotModelFabricRouteGroup
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export function summarizeLiveModelFabricProviders(
  providers: readonly ModelFabricProvider[] | undefined
): SnapshotLiveModelFabricProviderSummary[] {
  if (!providers || providers.length === 0) {
    return []
  }
  return providers.map((provider) => ({
    id: provider.id,
    label: provider.label,
    baseUrl: provider.baseUrl,
    protocol: provider.protocol,
    authHeaderMode: provider.authHeaderMode,
    allowPrivateNetwork: provider.allowPrivateNetwork === true,
    hasKeys: Array.isArray(provider.keys) && provider.keys.length > 0
  }))
}

export function isLegacySnapshotRpcError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'code' in err) {
    if (err.code === 'method_not_found' || err.code === -32601) {
      return true
    }
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

function isOriginBindingRefusalError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /resetKeysOnOriginChange|Refusing to migrate saved API keys across changed endpoint target/i.test(
    msg
  )
}

export type ImportSnapshotProvidersOptions = {
  liveProviders?: readonly SnapshotLiveModelFabricProviderSummary[]
  resetOriginBoundKeys?: boolean
}

export type ImportSnapshotProvidersResult = {
  applied: number
  skippedLegacy: number
  skippedOriginProtected: number
  skippedOriginProtectedIds: string[]
  appliedIds: Set<string>
}

/** Imports zero-key Model Fabric provider metadata placeholders, pre-validating origin-binding before writes. */
export async function importSnapshotModelFabricProviders(
  providers: readonly PelagoSnapshotModelFabricProvider[] | undefined,
  liveProviderIds: ReadonlySet<string> | null,
  mode: PelagoSnapshotImportMode,
  target: PelagoOrgRpcTarget,
  includePrivateNetwork = false,
  options: ImportSnapshotProvidersOptions = {}
): Promise<ImportSnapshotProvidersResult> {
  const appliedIds = new Set<string>()
  const skippedOriginProtectedIds: string[] = []
  if (!providers || providers.length === 0) {
    return {
      applied: 0,
      skippedLegacy: 0,
      skippedOriginProtected: 0,
      skippedOriginProtectedIds,
      appliedIds
    }
  }
  if (liveProviderIds === null) {
    return {
      applied: 0,
      skippedLegacy: providers.length,
      skippedOriginProtected: 0,
      skippedOriginProtectedIds,
      appliedIds
    }
  }

  const liveById = new Map((options.liveProviders ?? []).map((p) => [p.id, p]))
  const resetOriginBoundKeys = options.resetOriginBoundKeys === true
  const planned: {
    provider: PelagoSnapshotModelFabricProvider
    resetKeysOnOriginChange: boolean
  }[] = []

  // Pre-validate every provider before writing the first one so invalid endpoints never leave half-imported state.
  for (const provider of providers) {
    if (liveProviderIds.has(provider.id) && mode === 'merge') {
      continue
    }
    const liveProvider = liveById.get(provider.id)
    const originCheck =
      mode === 'replace' && liveProvider
        ? inspectSnapshotProviderOriginReset(liveProvider, provider, { includePrivateNetwork })
        : { requiresKeyReset: false, reasons: [] }
    if (originCheck.requiresKeyReset && !resetOriginBoundKeys) {
      skippedOriginProtectedIds.push(provider.id)
      continue
    }
    const urlCheck = normalizeProviderBaseUrl(provider.baseUrl, provider.protocol)
    if (!urlCheck.ok) {
      throw new Error(`Invalid endpoint URL for provider "${provider.id}": ${urlCheck.reason}`)
    }
    planned.push({
      provider,
      resetKeysOnOriginChange: originCheck.requiresKeyReset && resetOriginBoundKeys
    })
  }

  let applied = 0
  let skippedLegacy = 0
  for (const { provider, resetKeysOnOriginChange } of planned) {
    const outcome = await upsertModelFabricProvider(
      {
        id: provider.id,
        label: provider.label,
        presetId: provider.presetId,
        protocol: provider.protocol,
        baseUrl: provider.baseUrl,
        authHeaderMode: provider.authHeaderMode,
        enabled: provider.enabled,
        models: provider.models,
        failover: provider.failover,
        keyStrategy: mode === 'replace' ? (provider.keyStrategy ?? null) : provider.keyStrategy,
        cacheAffinity:
          mode === 'replace' ? (provider.cacheAffinity ?? null) : provider.cacheAffinity,
        allowPrivateNetwork: includePrivateNetwork && provider.allowPrivateNetwork === true,
        ...(resetKeysOnOriginChange ? { resetKeysOnOriginChange: true } : {})
      },
      target
    ).then(
      () => 'applied' as const,
      (err: unknown) => {
        if (isLegacySnapshotRpcError(err)) {
          return 'legacy' as const
        }
        if (!resetOriginBoundKeys && isOriginBindingRefusalError(err)) {
          return 'origin-protected' as const
        }
        throw err
      }
    )
    if (outcome === 'applied') {
      applied += 1
      appliedIds.add(provider.id)
    } else if (outcome === 'legacy') {
      skippedLegacy += 1
    } else {
      skippedOriginProtectedIds.push(provider.id)
    }
  }
  return {
    applied,
    skippedLegacy,
    skippedOriginProtected: skippedOriginProtectedIds.length,
    skippedOriginProtectedIds,
    appliedIds
  }
}

/** Imports zero-key cross-provider Model Fabric Route Groups, skipping legacy hosts/missing targets. */
export async function importSnapshotModelFabricRouteGroups(
  groups: readonly PelagoSnapshotModelFabricRouteGroup[] | undefined,
  liveGroupIds: ReadonlySet<string> | null,
  knownProviderIds: ReadonlySet<string>,
  mode: PelagoSnapshotImportMode,
  target: PelagoOrgRpcTarget
): Promise<{ applied: number; skippedLegacy: number; appliedIds: Set<string> }> {
  const appliedIds = new Set<string>()
  if (!groups || groups.length === 0) {
    return { applied: 0, skippedLegacy: 0, appliedIds }
  }
  if (liveGroupIds === null) {
    return { applied: 0, skippedLegacy: groups.length, appliedIds }
  }
  let applied = 0
  let skippedLegacy = 0
  for (const group of groups) {
    if (liveGroupIds.has(group.id) && mode === 'merge') {
      continue
    }
    const validTargets = group.targets.filter((t) => knownProviderIds.has(t.providerId))
    if (validTargets.length === 0) {
      continue
    }
    const ok = await upsertModelFabricRouteGroup(
      {
        ...group,
        cacheAffinity: mode === 'replace' ? (group.cacheAffinity ?? null) : group.cacheAffinity,
        targets: validTargets
      },
      target
    ).then(
      () => true,
      (err: unknown) => {
        if (isLegacySnapshotRpcError(err)) {
          return false
        }
        throw err
      }
    )
    if (ok) {
      applied += 1
      appliedIds.add(group.id)
    } else {
      skippedLegacy += 1
    }
  }
  return { applied, skippedLegacy, appliedIds }
}
