// Zero-key Model Fabric provider & Route Group snapshot importers for `.pelago.json`.
import {
  upsertModelFabricProvider,
  upsertModelFabricRouteGroup
} from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import type {
  PelagoSnapshotImportMode,
  PelagoSnapshotModelFabricProvider,
  PelagoSnapshotModelFabricRouteGroup
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export function isLegacySnapshotRpcError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'code' in err) {
    if (err.code === 'method_not_found' || err.code === -32601) {
      return true
    }
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

/** Imports zero-key Model Fabric provider metadata placeholders, gracefully skipping legacy hosts. */
export async function importSnapshotModelFabricProviders(
  providers: readonly PelagoSnapshotModelFabricProvider[] | undefined,
  liveProviderIds: ReadonlySet<string> | null,
  mode: PelagoSnapshotImportMode,
  target: PelagoOrgRpcTarget,
  includePrivateNetwork = false
): Promise<{ applied: number; skippedLegacy: number; appliedIds: Set<string> }> {
  const appliedIds = new Set<string>()
  if (!providers || providers.length === 0) {
    return { applied: 0, skippedLegacy: 0, appliedIds }
  }
  if (liveProviderIds === null) {
    return { applied: 0, skippedLegacy: providers.length, appliedIds }
  }
  let applied = 0
  let skippedLegacy = 0
  for (const provider of providers) {
    if (liveProviderIds.has(provider.id) && mode === 'merge') {
      continue
    }
    const ok = await upsertModelFabricProvider(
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
        allowPrivateNetwork: includePrivateNetwork && provider.allowPrivateNetwork === true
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
      appliedIds.add(provider.id)
    } else {
      skippedLegacy += 1
    }
  }
  return { applied, skippedLegacy, appliedIds }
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
