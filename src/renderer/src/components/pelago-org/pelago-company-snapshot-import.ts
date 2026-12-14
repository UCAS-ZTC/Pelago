// Dry-run diff preview and fail-closed ownerOnly RPC applier for `.pelago.json` company snapshots.
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import {
  computePelagoSnapshotDiff,
  type PelagoCompanySnapshot,
  type PelagoSnapshotDiffSummary,
  type PelagoSnapshotImportMode
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  isDefaultZtcSharedMemory,
  isDefaultZtcSharedSoul
} from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { listModelFabricProviders } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-client'
import { fetchPelagoModelCatalog } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import {
  readZtcSharedHub,
  saveZtcSharedDefaults,
  saveZtcSharedSoul
} from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { listZtcEventRules, upsertZtcEventRule } from '@/components/ztc-events/ztc-events-client'
import {
  fetchPelagoA2aStatus,
  isLegacyA2aRpcError
} from '@/components/pelago-a2a/pelago-a2a-client'
import {
  isLegacyPipelinesRpcError,
  listPelagoPipelines
} from '@/components/pelago-pipelines/pelago-pipelines-client'
import { importSnapshotDepartments } from './pelago-company-snapshot-departments'
import {
  importSnapshotTopicsAndBots,
  listLiveHostBotsForSnapshot
} from './pelago-company-snapshot-bots-topics'
import { importSnapshotPipelinesToHost } from './pelago-company-snapshot-pipelines'
import {
  buildSnapshotGovernancePatch,
  detectAutonomousGovernanceEscalation,
  isFactoryDefaultOrgTerminology,
  restoreSnapshotDepartmentHeads,
  type PelagoAutonomousPolicyEscalation
} from './pelago-company-snapshot-merge-helpers'
import {
  applySharedMemoryImport,
  importSnapshotModelFabricProviders,
  importSnapshotModelFabricRouteGroups,
  importSnapshotModelRegistry,
  isLegacySnapshotRpcError,
  pickDefaultsPatch,
  readDefinedDefaultKeys
} from './pelago-company-snapshot-patch'
import {
  fetchPelagoOrgState,
  savePelagoGovernanceSettings,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

export { isLegacySnapshotRpcError } from './pelago-company-snapshot-patch'

function ignoreLegacy<T>(fallback: T, extraCheck?: (err: unknown) => boolean) {
  return (err: unknown): T => {
    if (isLegacySnapshotRpcError(err) || extraCheck?.(err)) {
      return fallback
    }
    throw err
  }
}

async function fetchLiveSnapshotState(target: PelagoOrgRpcTarget) {
  const [
    orgState,
    sharedHub,
    modelCatalog,
    rulesRes,
    modelFabricRes,
    pipelinesRes,
    a2aRes,
    liveBots
  ] = await Promise.all([
    fetchPelagoOrgState(target),
    readZtcSharedHub(target),
    fetchPelagoModelCatalog({ includeExcluded: true }, target).catch(ignoreLegacy(null)),
    listZtcEventRules(target).catch(ignoreLegacy<{ rules: ZtcEventRule[] }>({ rules: [] })),
    listModelFabricProviders(target).catch(ignoreLegacy(null)),
    listPelagoPipelines(target, false).catch(
      ignoreLegacy({ pipelines: [] }, isLegacyPipelinesRpcError)
    ),
    target.kind === 'environment'
      ? Promise.resolve(null)
      : fetchPelagoA2aStatus(target).catch(ignoreLegacy(null, isLegacyA2aRpcError)),
    listLiveHostBotsForSnapshot(target)
  ])
  return {
    orgState,
    sharedHub,
    modelCatalog,
    rulesRes,
    modelFabricRes,
    pipelinesRes,
    a2aRes,
    liveBots
  }
}

export type PelagoSnapshotPreviewSummary = PelagoSnapshotDiffSummary & {
  autonomousPolicyEscalation?: PelagoAutonomousPolicyEscalation | null
}

export async function previewPelagoSnapshotImport(
  incoming: PelagoCompanySnapshot,
  target: PelagoOrgRpcTarget,
  mode: PelagoSnapshotImportMode,
  includeShellRules: boolean,
  options?: { includeAutonomousPolicy?: boolean }
): Promise<PelagoSnapshotPreviewSummary> {
  const {
    orgState,
    sharedHub,
    modelCatalog,
    rulesRes,
    modelFabricRes,
    pipelinesRes,
    a2aRes,
    liveBots
  } = await fetchLiveSnapshotState(target)
  const liveDepts = orgState.departments ?? []
  const liveProviders = modelFabricRes?.providers ?? []
  const livePipelines = pipelinesRes.pipelines
  const existingFacts = parseBotMemoryFacts(sharedHub.memory).map((f) => f.text.trim())
  const diff = computePelagoSnapshotDiff(
    incoming,
    {
      departmentIds: new Set(liveDepts.map((d) => d.deptId)),
      departmentNamesLower: new Set(liveDepts.map((d) => d.name.trim().toLowerCase())),
      ruleIds: new Set(rulesRes.rules.map((r) => r.id)),
      ruleNamesLower: new Set(rulesRes.rules.map((r) => r.name.trim().toLowerCase())),
      pipelineIds: new Set(livePipelines.map((p) => p.pipelineId)),
      pipelineNamesLower: new Set(livePipelines.map((p) => p.name.trim().toLowerCase())),
      hasCustomSoul: !isDefaultZtcSharedSoul(sharedHub.soul),
      hasMemoryFacts: existingFacts.length > 0 && !isDefaultZtcSharedMemory(sharedHub.memory),
      liveMemoryFacts: new Set(existingFacts),
      hasCompanyPolicy: Boolean(modelCatalog?.companyPolicy),
      hasCustomTerminology: !isFactoryDefaultOrgTerminology(orgState.orgTerminology),
      definedDefaultKeys: readDefinedDefaultKeys(sharedHub.defaults),
      supportsModelFabric: modelFabricRes !== null,
      liveProviderIds: new Set(liveProviders.map((p) => p.id)),
      liveProviderIdsWithKeys: new Set(
        liveProviders.filter((p) => p.keys.some((k) => k.enabled)).map((p) => p.id)
      ),
      liveRouteGroupIds: new Set((modelFabricRes?.routeGroups ?? []).map((g) => g.id)),
      liveA2aPeerIds: new Set((a2aRes?.peers ?? []).map((p) => p.peerId)),
      liveSharedTopicNamesLower: new Set(
        (sharedHub.topics ?? []).map((topic) => topic.trim().toLowerCase())
      ),
      liveBotNamesLower: new Set(liveBots.map((bot) => bot.name.trim().toLowerCase()))
    },
    mode,
    includeShellRules
  )
  const allowAutonomous = options?.includeAutonomousPolicy === true
  const autonomousPolicyEscalation = detectAutonomousGovernanceEscalation(incoming, orgState)
  const willUpdateGovernance =
    Object.keys(buildSnapshotGovernancePatch(incoming, orgState, mode, { allowAutonomous }))
      .length > 0
  return { ...diff, willUpdateGovernance, autonomousPolicyEscalation }
}

export async function applyPelagoSnapshotImport(params: {
  incoming: PelagoCompanySnapshot
  target: PelagoOrgRpcTarget
  mode: PelagoSnapshotImportMode
  includeShellRules: boolean
  includePrivateNetwork?: boolean
  includeAutonomousPolicy?: boolean
}): Promise<{
  departmentsApplied: number
  rulesApplied: number
  pipelinesApplied: number
  factsAdded: number
  topicsApplied: number
  botsApplied: number
  providersApplied: number
  providersSkippedLegacy: number
  routeGroupsApplied: number
  routeGroupsSkippedLegacy: number
}> {
  const {
    incoming,
    target,
    mode,
    includeShellRules,
    includePrivateNetwork = false,
    includeAutonomousPolicy = false
  } = params
  const { orgState, sharedHub, modelCatalog, rulesRes, modelFabricRes, liveBots } =
    await fetchLiveSnapshotState(target)
  const preExistingBotIds = new Set(liveBots.map((bot) => bot.id))

  const liveProviderIds =
    modelFabricRes === null ? null : new Set(modelFabricRes.providers.map((p) => p.id))
  const providerImport = await importSnapshotModelFabricProviders(
    incoming.modelFabricProviders,
    liveProviderIds,
    mode,
    target,
    includePrivateNetwork
  )
  const knownProviderIds = new Set([...(liveProviderIds ?? []), ...providerImport.appliedIds])
  const routeGroupImport = await importSnapshotModelFabricRouteGroups(
    incoming.modelFabricRouteGroups,
    modelFabricRes === null ? null : new Set((modelFabricRes.routeGroups ?? []).map((g) => g.id)),
    knownProviderIds,
    mode,
    target
  )

  const defaultsPatch = pickDefaultsPatch(incoming.sharedDefaults, sharedHub.defaults, mode)
  if (Object.keys(defaultsPatch).length > 0) {
    await saveZtcSharedDefaults(defaultsPatch, target)
  }

  const governancePatch = buildSnapshotGovernancePatch(incoming, orgState, mode, {
    allowAutonomous: includeAutonomousPolicy
  })
  if (Object.keys(governancePatch).length > 0) {
    await savePelagoGovernanceSettings(governancePatch, target)
  }

  if (
    typeof incoming.sharedSoul === 'string' &&
    incoming.sharedSoul.trim().length > 0 &&
    (mode === 'replace' || isDefaultZtcSharedSoul(sharedHub.soul))
  ) {
    await saveZtcSharedSoul(incoming.sharedSoul, undefined, target)
  }

  const factsAdded =
    typeof incoming.sharedMemory === 'string'
      ? await applySharedMemoryImport(incoming.sharedMemory, sharedHub.memory, mode, target)
      : 0

  const { departmentsApplied, snapshotIdToLiveId } = await importSnapshotDepartments({
    incoming,
    existingDepartments: orgState.departments ?? [],
    hasModelCatalog: modelCatalog !== null,
    mode,
    target
  })

  const { topicsApplied, botsApplied } = await importSnapshotTopicsAndBots({
    incoming,
    existingTopics: sharedHub.topics ?? [],
    departmentIdMap: snapshotIdToLiveId,
    target,
    mode
  })

  await restoreSnapshotDepartmentHeads({
    incoming,
    snapshotIdToLiveId,
    mode,
    target,
    preExistingBotIds
  })

  await importSnapshotModelRegistry(incoming, modelCatalog, mode, target)

  const liveRuleById = new Map(rulesRes.rules.map((r) => [r.id, r]))
  const liveRuleByName = new Map(rulesRes.rules.map((r) => [r.name.trim().toLowerCase(), r]))
  let rulesApplied = 0
  for (const rule of incoming.eventRules ?? []) {
    const hasShell = rule.routes.some((route) => route.action.kind === 'run_command')
    if (hasShell && !includeShellRules) {
      continue
    }
    const match =
      (rule.id !== undefined ? liveRuleById.get(rule.id) : undefined) ??
      liveRuleByName.get(rule.name.trim().toLowerCase())
    if (match && mode === 'merge') {
      continue
    }
    await upsertZtcEventRule(match ? { ...rule, id: match.id } : rule, target)
    rulesApplied += 1
  }

  const pipelinesApplied = await importSnapshotPipelinesToHost({
    incoming,
    mode,
    includeShellRules,
    includePrivateNetwork,
    target
  })

  return {
    departmentsApplied,
    rulesApplied,
    pipelinesApplied,
    factsAdded,
    topicsApplied,
    botsApplied,
    providersApplied: providerImport.applied,
    providersSkippedLegacy: providerImport.skippedLegacy,
    routeGroupsApplied: routeGroupImport.applied,
    routeGroupsSkippedLegacy: routeGroupImport.skippedLegacy
  }
}
