// Sub-section diff helpers (Model Fabric, Shared Topics, AI Employee Blueprints) for `.pelago.json` snapshots.
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotImportMode
} from './pelago-company-snapshot-schema'

export type SnapshotLiveFabricAndV2State = {
  supportsModelFabric?: boolean
  liveProviderIds?: ReadonlySet<string>
  liveProviderIdsWithKeys?: ReadonlySet<string>
  liveRouteGroupIds?: ReadonlySet<string>
  liveSharedTopicNamesLower?: ReadonlySet<string>
  liveBotNamesLower?: ReadonlySet<string>
}

export function diffSnapshotModelFabricAndV2(
  incoming: PelagoCompanySnapshot,
  live: SnapshotLiveFabricAndV2State,
  mode: PelagoSnapshotImportMode
) {
  const incomingProviders = incoming.modelFabricProviders ?? []
  const incomingGroups = incoming.modelFabricRouteGroups ?? []
  const modelFabricUnsupported =
    live.supportsModelFabric === false &&
    (incomingProviders.length > 0 || incomingGroups.length > 0)
  let modelFabricProvidersToAdd = 0
  let modelFabricProvidersToUpdate = 0
  let modelFabricProvidersMissingKeys = 0
  let modelFabricPrivateNetworkCount = 0
  let modelFabricRouteGroupsToAdd = 0
  let modelFabricRouteGroupsToUpdate = 0
  if (!modelFabricUnsupported) {
    for (const provider of incomingProviders) {
      const exists = live.liveProviderIds?.has(provider.id) ?? false
      const willApply = !exists || mode === 'replace'
      if (!exists) {
        modelFabricProvidersToAdd += 1
      } else if (mode === 'replace') {
        modelFabricProvidersToUpdate += 1
      }
      const hasKey = live.liveProviderIdsWithKeys?.has(provider.id) ?? false
      if (willApply && provider.enabled && provider.authHeaderMode !== 'none' && !hasKey) {
        modelFabricProvidersMissingKeys += 1
      }
      if (willApply && provider.allowPrivateNetwork === true) {
        modelFabricPrivateNetworkCount += 1
      }
    }
    const knownProviderIds =
      live.liveProviderIds !== undefined
        ? new Set([...live.liveProviderIds, ...incomingProviders.map((p) => p.id)])
        : null
    for (const group of incomingGroups) {
      if (knownProviderIds && !group.targets.some((t) => knownProviderIds.has(t.providerId))) {
        continue
      }
      const exists = live.liveRouteGroupIds?.has(group.id) ?? false
      if (!exists) {
        modelFabricRouteGroupsToAdd += 1
      } else if (mode === 'replace') {
        modelFabricRouteGroupsToUpdate += 1
      }
    }
  }

  let sharedTopicsToAdd = 0
  let sharedTopicsToUpdate = 0
  for (const topic of incoming.sharedTopics ?? []) {
    const exists = live.liveSharedTopicNamesLower?.has(topic.name.trim().toLowerCase()) ?? false
    if (!exists) {
      sharedTopicsToAdd += 1
    } else if (mode === 'replace') {
      sharedTopicsToUpdate += 1
    }
  }

  let botsToAdd = 0
  let botsToUpdate = 0
  let botsChiefOrSoulCount = 0
  for (const bot of incoming.bots ?? []) {
    const exists = live.liveBotNamesLower?.has(bot.name.trim().toLowerCase()) ?? false
    const willApply = !exists || mode === 'replace'
    if (!exists) {
      botsToAdd += 1
    } else if (mode === 'replace') {
      botsToUpdate += 1
    }
    if (
      willApply &&
      (bot.role === 'chief' || (typeof bot.soul === 'string' && bot.soul.trim().length > 0))
    ) {
      botsChiefOrSoulCount += 1
    }
  }

  return {
    sharedTopicsToAdd,
    sharedTopicsToUpdate,
    botsToAdd,
    botsToUpdate,
    botsChiefOrSoulCount,
    modelFabricProvidersToAdd,
    modelFabricProvidersToUpdate,
    modelFabricProvidersMissingKeys,
    modelFabricPrivateNetworkCount,
    modelFabricRouteGroupsToAdd,
    modelFabricRouteGroupsToUpdate,
    modelFabricUnsupported
  }
}
