// Sub-section diff helpers (Model Fabric, Shared Topics, AI Employee Blueprints) for `.pelago.json` snapshots.
import { collectPipelineBotTargets } from './pelago-pipeline-ast-checks'
import type { PelagoPipelineNode } from './pelago-pipeline-contract'
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotImportMode,
  PelagoSnapshotPipeline
} from './pelago-company-snapshot-schema'

export type SnapshotLiveFabricAndV2State = {
  supportsModelFabric?: boolean
  liveProviderIds?: ReadonlySet<string>
  liveProviderIdsWithKeys?: ReadonlySet<string>
  liveRouteGroupIds?: ReadonlySet<string>
  liveSharedTopicNamesLower?: ReadonlySet<string>
  liveSharedSkillKeysLower?: ReadonlySet<string>
  liveBotNamesLower?: ReadonlySet<string>
}

function isDynamicOrTemplateRef(ref: string): boolean {
  const trimmed = ref.trim()
  return trimmed.startsWith('$') || trimmed.includes('{{')
}

function pipelineHasDepartmentMemorySink(node: PelagoPipelineNode): boolean {
  if (node.kind === 'agent_step' || node.kind === 'remote_agent_step') {
    return (node.sinks ?? []).some(
      (sink) =>
        sink.kind === 'append_memory' &&
        sink.scope === 'department' &&
        Boolean(sink.departmentId?.trim()) &&
        !isDynamicOrTemplateRef(sink.departmentId!)
    )
  }
  if (node.kind === 'sequence') {
    return node.steps.some(pipelineHasDepartmentMemorySink)
  }
  if (node.kind === 'parallel') {
    return node.branches.some(pipelineHasDepartmentMemorySink)
  }
  if (node.kind === 'loop') {
    return node.body.some(pipelineHasDepartmentMemorySink)
  }
  if (node.kind === 'branch') {
    return (
      node.thenSteps.some(pipelineHasDepartmentMemorySink) ||
      (node.elseSteps ?? []).some(pipelineHasDepartmentMemorySink)
    )
  }
  return false
}

/** Counts pipelines referencing concrete bot/department IDs that require remapping or verification on another host. */
export function countCrossHostPipelines(
  pipelines: readonly PelagoSnapshotPipeline[] | undefined
): number {
  if (!pipelines) {
    return 0
  }
  return pipelines.filter((pipe) => {
    if (pipe.ownerBotId && !isDynamicOrTemplateRef(pipe.ownerBotId)) {
      return true
    }
    const targets = collectPipelineBotTargets(pipe.rootNode)
    if (targets.some((target) => !isDynamicOrTemplateRef(target))) {
      return true
    }
    return pipelineHasDepartmentMemorySink(pipe.rootNode)
  }).length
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

  let sharedSkillsToAdd = 0
  let sharedSkillsToUpdate = 0
  for (const file of incoming.sharedSkills ?? []) {
    const key = `${file.skillName.trim().toLowerCase()}/${file.relativePath.trim().toLowerCase()}`
    const exists = live.liveSharedSkillKeysLower?.has(key) ?? false
    if (!exists) {
      sharedSkillsToAdd += 1
    } else if (mode === 'replace') {
      sharedSkillsToUpdate += 1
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
      (bot.role === 'chief' ||
        bot.permissionMode === 'full-access' ||
        Boolean(bot.authority?.allowShellEventRules || bot.authority?.allowAutoCreateSubordinates) ||
        (typeof bot.soul === 'string' && bot.soul.trim().length > 0))
    ) {
      botsChiefOrSoulCount += 1
    }
  }

  return {
    sharedTopicsToAdd,
    sharedTopicsToUpdate,
    sharedSkillsToAdd,
    sharedSkillsToUpdate,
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
