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
import {
  pipelineContainsShellGate,
  pipelineContainsWriteFileSink
} from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import { listPelagoPipelines } from '@/components/pelago-pipelines/pelago-pipelines-client'
import {
  saveZtcSharedDefaults,
  saveZtcSharedSoul
} from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { importSnapshotDepartments } from './pelago-company-snapshot-departments'
import {
  importSnapshotTopicsAndBots,
  listLiveHostBotsForSnapshot
} from './pelago-company-snapshot-bots-topics'
import { summarizeLiveModelFabricProviders } from './pelago-company-snapshot-fabric-import'
import { importSnapshotGroupMetaToHost } from './pelago-company-snapshot-group-meta'
import { fetchLiveSnapshotState } from './pelago-company-snapshot-live-state'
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
  pickDefaultsPatch,
  readDefinedDefaultKeys
} from './pelago-company-snapshot-patch'
import { importSnapshotPipelinesToHost } from './pelago-company-snapshot-pipelines'
import {
  importRemappedSnapshotEventRules,
  sortSnapshotPipelinesChildrenFirst,
  type SnapshotIdRemapContext
} from './pelago-company-snapshot-remap'
import { importSnapshotSkillAudiences } from './pelago-company-snapshot-skill-audiences'
import { importSnapshotSharedSkills } from './pelago-company-snapshot-skills'
import { savePelagoGovernanceSettings, type PelagoOrgRpcTarget } from './pelago-org-client'

export { isLegacySnapshotRpcError } from './pelago-company-snapshot-patch'

export type PelagoSnapshotPreviewSummary = PelagoSnapshotDiffSummary & {
  autonomousPolicyEscalation?: PelagoAutonomousPolicyEscalation | null
}

export async function previewPelagoSnapshotImport(
  incoming: PelagoCompanySnapshot,
  target: PelagoOrgRpcTarget,
  mode: PelagoSnapshotImportMode,
  includeShellRules: boolean,
  options?: {
    includeAutonomousPolicy?: boolean
    includePrivateNetwork?: boolean
    resetOriginBoundKeys?: boolean
  }
): Promise<PelagoSnapshotPreviewSummary> {
  const {
    orgState, sharedHub, modelCatalog, rulesRes, modelFabricRes,
    liveProviderSummaries, pipelinesRes, a2aRes, liveBots, liveSharedSkills
  } = await fetchLiveSnapshotState(target)
  const liveDepts = orgState.departments ?? []
  const liveProviders = modelFabricRes?.providers ?? []
  const providerSummaries =
    liveProviderSummaries ?? summarizeLiveModelFabricProviders(liveProviders)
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
      liveGovernancePolicy: orgState.governancePolicy,
      liveDefaultDelegationTimeoutMinutes: orgState.defaultDelegationTimeoutMinutes,
      liveChiefGroupTriage: orgState.chiefGroupTriage,
      allowAutonomousPolicy: options?.includeAutonomousPolicy === true,
      definedDefaultKeys: readDefinedDefaultKeys(sharedHub.defaults),
      supportsModelFabric: modelFabricRes !== null,
      liveProviderIds: new Set(liveProviders.map((p) => p.id)),
      liveProviderIdsWithKeys: new Set(
        liveProviders.filter((p) => p.keys.some((k) => k.enabled)).map((p) => p.id)
      ),
      liveProviders: providerSummaries,
      ...(options?.includePrivateNetwork !== undefined
        ? { includePrivateNetwork: options.includePrivateNetwork }
        : {}),
      ...(options?.resetOriginBoundKeys !== undefined
        ? { resetOriginBoundKeys: options.resetOriginBoundKeys }
        : {}),
      liveRouteGroupIds: new Set((modelFabricRes?.routeGroups ?? []).map((g) => g.id)),
      liveA2aPeerIds: new Set((a2aRes?.peers ?? []).map((p) => p.peerId)),
      isRemoteHost: target.kind === 'environment',
      liveSharedTopicNamesLower: new Set((sharedHub.topics ?? []).map((t) => t.trim().toLowerCase())),
      liveSharedSkillKeysLower: new Set(
        liveSharedSkills.map(
          (i) => `${i.skillName.trim().toLowerCase()}/${i.relativePath.trim().toLowerCase()}`
        )
      ),
      liveBotNamesLower: new Set(liveBots.map((bot) => bot.name.trim().toLowerCase()))
    },
    mode,
    includeShellRules
  )
  const allowAutonomous = options?.includeAutonomousPolicy === true
  const autonomousPolicyEscalation = detectAutonomousGovernanceEscalation(incoming, orgState)
  const willUpdateGovernance =
    Object.keys(buildSnapshotGovernancePatch(incoming, orgState, mode, { allowAutonomous })).length > 0
  return { ...diff, willUpdateGovernance, autonomousPolicyEscalation }
}

export async function applyPelagoSnapshotImport(params: {
  incoming: PelagoCompanySnapshot
  target: PelagoOrgRpcTarget
  mode: PelagoSnapshotImportMode
  includeShellRules: boolean
  includePrivateNetwork?: boolean
  includeAutonomousPolicy?: boolean
  resetOriginBoundKeys?: boolean
}) {
  const {
    incoming, target, mode, includeShellRules,
    includePrivateNetwork = false,
    includeAutonomousPolicy = false,
    resetOriginBoundKeys = false
  } = params
  const {
    orgState, sharedHub, modelCatalog, rulesRes, modelFabricRes,
    liveProviderSummaries, pipelinesRes, liveBots, liveSharedSkills
  } = await fetchLiveSnapshotState(target)
  const preExistingBotIds = new Set(liveBots.map((bot) => bot.id))

  const liveProviderIds =
    modelFabricRes === null ? null : new Set(modelFabricRes.providers.map((p) => p.id))
  const providerSummaries =
    liveProviderSummaries ?? summarizeLiveModelFabricProviders(modelFabricRes?.providers)
  const providerImport = await importSnapshotModelFabricProviders(
    incoming.modelFabricProviders,
    liveProviderIds,
    mode,
    target,
    includePrivateNetwork,
    { liveProviders: providerSummaries, resetOriginBoundKeys }
  )
  const knownProviderIds = new Set([...(liveProviderIds ?? []), ...providerImport.appliedIds])
  const liveRouteGroupIds =
    modelFabricRes === null ? null : new Set((modelFabricRes.routeGroups ?? []).map((g) => g.id))
  const routeGroupImport = await importSnapshotModelFabricRouteGroups(
    incoming.modelFabricRouteGroups, liveRouteGroupIds, knownProviderIds, mode, target
  )
  const knownRouteGroupIds = new Set([...(liveRouteGroupIds ?? []), ...routeGroupImport.appliedIds])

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
    incoming, existingDepartments: orgState.departments ?? [],
    hasModelCatalog: modelCatalog !== null, mode, target
  })
  const skillsApplied = await importSnapshotSharedSkills(incoming, mode, target)
  const { topicsApplied, botsApplied, botIdMap } = await importSnapshotTopicsAndBots({
    incoming, existingTopics: sharedHub.topics ?? [],
    departmentIdMap: snapshotIdToLiveId, knownProviderIds, knownRouteGroupIds, target, mode
  })
  await importSnapshotSkillAudiences({
    incoming, liveSkills: liveSharedSkills, departmentIdMap: snapshotIdToLiveId, botIdMap, mode, target
  })
  await restoreSnapshotDepartmentHeads({
    incoming, snapshotIdToLiveId, mode, target, preExistingBotIds
  })
  await importSnapshotModelRegistry(incoming, modelCatalog, mode, target)

  const postImportBots =
    (incoming.eventRules?.length ?? 0) > 0 ||
    (incoming.pipelines?.length ?? 0) > 0 ||
    (incoming.groupMeta?.length ?? 0) > 0
      ? await listLiveHostBotsForSnapshot(target)
      : liveBots
  if ((incoming.groupMeta?.length ?? 0) > 0) {
    await importSnapshotGroupMetaToHost({
      incoming, existingGroupMeta: orgState.groupMeta, departmentIdMap: snapshotIdToLiveId,
      botIdMap, liveBots: postImportBots, mode, target
    })
  }
  const livePipeById = new Map(pipelinesRes.pipelines.map((p): [string, string] => [p.pipelineId, p.pipelineId]))
  const livePipeByName = new Map(pipelinesRes.pipelines.map((p): [string, string] => [p.name.trim().toLowerCase(), p.pipelineId]))
  const pipelineIdMap = new Map<string, string>()
  const livePipelineIds = new Set<string>(livePipeById.keys())
  const orderedPipelines = sortSnapshotPipelinesChildrenFirst(incoming.pipelines ?? [])
  const isRemoteHost = target.kind === 'environment'
  for (const rawPipe of orderedPipelines) {
    const matchId = (rawPipe.pipelineId ? livePipeById.get(rawPipe.pipelineId) : undefined) ?? livePipeByName.get(rawPipe.name.trim().toLowerCase())
    if (matchId) {
      if (rawPipe.pipelineId) { pipelineIdMap.set(rawPipe.pipelineId, matchId) }
      livePipelineIds.add(matchId)
      continue
    }
    const skippedPriv = (pipelineContainsShellGate(rawPipe.rootNode) || pipelineContainsWriteFileSink(rawPipe.rootNode)) && (!includeShellRules || isRemoteHost)
    if (!skippedPriv && rawPipe.pipelineId) {
      pipelineIdMap.set(rawPipe.pipelineId, rawPipe.pipelineId)
      livePipelineIds.add(rawPipe.pipelineId)
    }
  }
  const remapContext: SnapshotIdRemapContext = {
    botIdMap: botIdMap ?? new Map(),
    departmentIdMap: snapshotIdToLiveId,
    liveBotIds: new Set(postImportBots.map((b) => b.id)),
    liveBotNamesLower: new Set(postImportBots.map((b) => b.name.trim().toLowerCase())),
    liveDepartmentIds: new Set([...(orgState.departments ?? []).map((d) => d.deptId), ...snapshotIdToLiveId.values()]),
    pipelineIdMap,
    livePipelineIds
  }

  // Import pipelines (children before parents) BEFORE eventRules so run_pipeline refs resolve cleanly.
  const pipeResult = await importSnapshotPipelinesToHost({
    incoming: orderedPipelines.length > 0 ? { ...incoming, pipelines: orderedPipelines } : incoming,
    mode, includeShellRules, includePrivateNetwork, remapContext, target
  })
  const pipelinesApplied = typeof pipeResult === 'number' ? pipeResult : pipeResult.pipelinesApplied
  const unresolvedPipelineRefs = typeof pipeResult === 'number' ? 0 : pipeResult.unresolvedPipelineRefs

  if (orderedPipelines.length > 0 && (incoming.eventRules?.length ?? 0) > 0) {
    const postPipesRes = await listPelagoPipelines(target, false).catch(() => null)
    if (postPipesRes) {
      const postById = new Map(postPipesRes.pipelines.map((p) => [p.pipelineId, p]))
      const postByName = new Map(postPipesRes.pipelines.map((p) => [p.name.trim().toLowerCase(), p]))
      for (const p of postPipesRes.pipelines) { livePipelineIds.add(p.pipelineId) }
      for (const rawPipe of orderedPipelines) {
        if (!rawPipe.pipelineId) { continue }
        const liveMatch = postById.get(rawPipe.pipelineId) ?? postByName.get(rawPipe.name.trim().toLowerCase())
        if (liveMatch) {
          pipelineIdMap.set(rawPipe.pipelineId, liveMatch.pipelineId)
          livePipelineIds.add(liveMatch.pipelineId)
        }
      }
    }
  }

  const { rulesApplied, unresolvedRuleRefs } = await importRemappedSnapshotEventRules({
    incomingRules: incoming.eventRules, liveRules: rulesRes.rules, mode, includeShellRules, remapContext, target
  })

  return {
    departmentsApplied, rulesApplied, pipelinesApplied, factsAdded, topicsApplied, skillsApplied, botsApplied,
    providersApplied: providerImport.applied, providersSkippedLegacy: providerImport.skippedLegacy,
    providersSkippedOriginProtected: providerImport.skippedOriginProtected ?? 0,
    providersSkippedOriginProtectedIds: providerImport.skippedOriginProtectedIds ?? [],
    routeGroupsApplied: routeGroupImport.applied, routeGroupsSkippedLegacy: routeGroupImport.skippedLegacy,
    unresolvedRuleRefs, unresolvedPipelineRefs
  }
}
