// Pure dry-run diff preview comparing a validated `.pelago.json` snapshot against live host state.
import { parseBotMemoryFacts } from '../bot-memory-lines'
import {
  pipelineContainsRemoteAgent,
  pipelineContainsShellGate,
  pipelineContainsWriteFileSink
} from './pelago-pipeline-ast-checks'
import {
  countCrossHostPipelines,
  diffSnapshotModelFabricAndV2,
  inspectSnapshotProviderOriginReset,
  type SnapshotLiveFabricAndV2State,
  type SnapshotLiveModelFabricProviderSummary,
  type SnapshotOriginResetProviderDetail
} from './pelago-company-snapshot-diff-v2'
import {
  PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
  type PelagoGovernancePolicy
} from './pelago-org-schema'
import { DEFAULT_ZTC_SHARED_BOT_DEFAULTS } from './ztc-shared-defaults-schema'
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotEventRule,
  PelagoSnapshotImportMode
} from './pelago-company-snapshot-schema'

export {
  countCrossHostPipelines,
  inspectSnapshotProviderOriginReset,
  type SnapshotLiveModelFabricProviderSummary,
  type SnapshotOriginResetProviderDetail
}

export type PelagoSnapshotDiffSummary = {
  mode: PelagoSnapshotImportMode
  departmentsToAdd: number
  departmentsToUpdate: number
  departmentsToSkip: number
  modelOverridesCount: number
  rulesToAdd: number
  rulesToUpdate: number
  rulesToSkip: number
  shellCommandRuleCount: number
  crossHostRuleCount: number
  pipelinesToAdd: number
  pipelinesToUpdate: number
  pipelinesToSkip: number
  shellGatePipelineCount: number
  remoteSkippedPrivilegedPipelineCount: number
  crossHostPipelineCount: number
  remoteAgentPipelineCount: number
  scheduledPipelineCount: number
  a2aPeersToAdd: number
  a2aPeersToUpdate: number
  a2aPeersToSkip: number
  a2aPeersPrivateNetworkCount: number
  remoteSkippedA2aPeerCount: number
  willUpdateSoul: boolean
  willUpdateMemory: boolean
  memoryFactsToAdd: number
  sharedTopicsToAdd: number
  sharedTopicsToUpdate: number
  sharedSkillsToAdd: number
  sharedSkillsToUpdate: number
  botsToAdd: number
  botsToUpdate: number
  botsChiefOrSoulCount: number
  willUpdateGovernance: boolean
  willUpdateCompanyPolicy: boolean
  willUpdateDefaults: boolean
  modelFabricProvidersToAdd: number
  modelFabricProvidersToUpdate: number
  modelFabricProvidersMissingKeys: number
  modelFabricPrivateNetworkCount: number
  modelFabricOriginResetProviderIds: string[]
  modelFabricOriginResetProviders?: SnapshotOriginResetProviderDetail[]
  modelFabricRouteGroupsToAdd: number
  modelFabricRouteGroupsToUpdate: number
  modelFabricUnsupported: boolean
}

export function countShellCommandRules(
  rules: readonly PelagoSnapshotEventRule[] | undefined
): number {
  if (!rules) {
    return 0
  }
  return rules.filter((rule) => rule.routes.some((route) => route.action.kind === 'run_command'))
    .length
}

/** Counts event rules referencing machine-local bot, pipeline, or automation IDs that may require re-binding on another host. */
export function countCrossHostRules(rules: readonly PelagoSnapshotEventRule[] | undefined): number {
  if (!rules) {
    return 0
  }
  return rules.filter((rule) =>
    rule.routes.some(
      (route) =>
        route.action.kind === 'wake_bot' ||
        route.action.kind === 'run_automation' ||
        route.action.kind === 'run_pipeline' ||
        ((route.action.kind === 'upsert_card' || route.action.kind === 'patch_card') &&
          Boolean(route.action.ownerBotId))
    )
  ).length
}

const GOVERNANCE_STRICTNESS: Record<PelagoGovernancePolicy, number> = {
  autonomous: 0,
  balanced: 1,
  approval: 2
}

export function computePelagoSnapshotDiff(
  incoming: PelagoCompanySnapshot,
  live: {
    departmentIds: ReadonlySet<string>
    departmentNamesLower: ReadonlySet<string>
    ruleIds: ReadonlySet<string>
    ruleNamesLower: ReadonlySet<string>
    hasCustomSoul: boolean
    hasMemoryFacts: boolean
    liveMemoryFacts?: ReadonlySet<string>
    hasCompanyPolicy: boolean
    hasCustomTerminology?: boolean
    liveGovernancePolicy?: PelagoGovernancePolicy
    liveDefaultDelegationTimeoutMinutes?: number
    liveChiefGroupTriage?: boolean
    allowAutonomousPolicy?: boolean
    definedDefaultKeys?: ReadonlySet<string>
    pipelineIds?: ReadonlySet<string>
    pipelineNamesLower?: ReadonlySet<string>
    liveA2aPeerIds?: ReadonlySet<string>
    isRemoteHost?: boolean
  } & SnapshotLiveFabricAndV2State,
  mode: PelagoSnapshotImportMode,
  includeShellRules = false
): PelagoSnapshotDiffSummary {
  let departmentsToAdd = 0
  let departmentsToUpdate = 0
  let departmentsToSkip = 0
  for (const dept of incoming.departments ?? []) {
    const exists = live.departmentIds.has(dept.deptId) || live.departmentNamesLower.has(dept.name.trim().toLowerCase())
    if (!exists) { departmentsToAdd += 1 } else if (mode === 'replace') { departmentsToUpdate += 1 } else { departmentsToSkip += 1 }
  }

  const shellCommandRuleCount = countShellCommandRules(incoming.eventRules)
  const crossHostRuleCount = countCrossHostRules(incoming.eventRules)
  let rulesToAdd = 0
  let rulesToUpdate = 0
  let rulesToSkip = 0
  for (const rule of incoming.eventRules ?? []) {
    if (rule.routes.some((route) => route.action.kind === 'run_command') && !includeShellRules) {
      rulesToSkip += 1
      continue
    }
    const exists = (rule.id !== undefined && live.ruleIds.has(rule.id)) || live.ruleNamesLower.has(rule.name.trim().toLowerCase())
    if (!exists) { rulesToAdd += 1 } else if (mode === 'replace') { rulesToUpdate += 1 } else { rulesToSkip += 1 }
  }

  const isRemoteHost = live.isRemoteHost === true
  const crossHostPipelineCount = countCrossHostPipelines(incoming.pipelines)
  let shellGatePipelineCount = 0
  let remoteSkippedPrivilegedPipelineCount = 0
  let remoteAgentPipelineCount = 0
  let scheduledPipelineCount = 0
  let pipelinesToAdd = 0
  let pipelinesToUpdate = 0
  let pipelinesToSkip = 0
  for (const pipe of incoming.pipelines ?? []) {
    remoteAgentPipelineCount += pipelineContainsRemoteAgent(pipe.rootNode) ? 1 : 0
    scheduledPipelineCount += pipe.schedule ? 1 : 0
    if (pipelineContainsShellGate(pipe.rootNode) || pipelineContainsWriteFileSink(pipe.rootNode)) {
      shellGatePipelineCount += 1
      if (isRemoteHost || !includeShellRules) {
        remoteSkippedPrivilegedPipelineCount += isRemoteHost ? 1 : 0
        pipelinesToSkip += 1
        continue
      }
    }
    const exists = (pipe.pipelineId !== undefined && Boolean(live.pipelineIds?.has(pipe.pipelineId))) || Boolean(live.pipelineNamesLower?.has(pipe.name.trim().toLowerCase()))
    if (!exists) { pipelinesToAdd += 1 } else if (mode === 'replace') { pipelinesToUpdate += 1 } else { pipelinesToSkip += 1 }
  }
  let a2aPeersToAdd = 0
  let a2aPeersToUpdate = 0
  let a2aPeersToSkip = 0
  let a2aPeersPrivateNetworkCount = 0
  const remoteSkippedA2aPeerCount = isRemoteHost ? (incoming.a2aPeers?.length ?? 0) : 0
  if (isRemoteHost) {
    a2aPeersToSkip = remoteSkippedA2aPeerCount
  } else {
    for (const peer of incoming.a2aPeers ?? []) {
      const exists = live.liveA2aPeerIds?.has(peer.peerId) ?? false
      if (!exists) { a2aPeersToAdd += 1 } else if (mode === 'replace') { a2aPeersToUpdate += 1 } else { a2aPeersToSkip += 1 }
      a2aPeersPrivateNetworkCount += (!exists || mode === 'replace') && peer.allowPrivateNetwork === true ? 1 : 0
    }
  }

  const incomingFacts =
    typeof incoming.sharedMemory === 'string'
      ? parseBotMemoryFacts(incoming.sharedMemory)
          .map((f) => f.text.trim())
          .filter((text) => text.length > 0 && text.length <= 2_000)
      : []
  const uniqueIncomingFacts = [...new Set(incomingFacts)]
  const existingFactSet = live.liveMemoryFacts ?? new Set<string>()
  const memoryFactsToAdd = uniqueIncomingFacts.filter((f) => !existingFactSet.has(f)).length
  const incomingFactSet = new Set(uniqueIncomingFacts)
  const willUpdateMemory =
    typeof incoming.sharedMemory === 'string' &&
    (mode === 'replace'
      ? memoryFactsToAdd > 0 ||
        (live.hasMemoryFacts && [...existingFactSet].some((old) => !incomingFactSet.has(old)))
      : memoryFactsToAdd > 0)

  const defaultEntries = incoming.sharedDefaults
    ? Object.entries(incoming.sharedDefaults).filter(([, val]) => val !== undefined)
    : []
  const isNonFactoryDefaultEntry = (key: string, val: unknown): boolean => {
    if (val === undefined || val === null) {
      return false
    }
    const factoryDefaults = DEFAULT_ZTC_SHARED_BOT_DEFAULTS as Record<string, unknown>
    return key in factoryDefaults ? val !== factoryDefaults[key] : true
  }
  const willUpdateDefaults =
    defaultEntries.length > 0 &&
    (mode === 'replace' ||
      defaultEntries.some(
        ([key, val]) =>
          isNonFactoryDefaultEntry(key, val) && !(live.definedDefaultKeys?.has(key) ?? false)
      ))

  const asksAutonomousEscalation =
    incoming.governancePolicy === 'autonomous' &&
    live.liveGovernancePolicy !== undefined &&
    live.liveGovernancePolicy !== 'autonomous'
  const allowAutonomous = live.allowAutonomousPolicy === true
  const replaceHasPolicy =
    incoming.governancePolicy !== undefined && (!asksAutonomousEscalation || allowAutonomous)
  const hasAnyReplaceGovernance =
    replaceHasPolicy ||
    incoming.defaultDelegationTimeoutMinutes !== undefined ||
    incoming.chiefGroupTriage !== undefined ||
    incoming.orgTerminology !== undefined
  const canTightenPolicy =
    incoming.governancePolicy !== undefined &&
    live.liveGovernancePolicy === 'balanced' &&
    GOVERNANCE_STRICTNESS[incoming.governancePolicy] > GOVERNANCE_STRICTNESS[live.liveGovernancePolicy]
  const willUpdateTimeout =
    incoming.defaultDelegationTimeoutMinutes !== undefined &&
    live.liveDefaultDelegationTimeoutMinutes === PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES &&
    incoming.defaultDelegationTimeoutMinutes !== PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES
  const defaultChiefTriage = DEFAULT_ZTC_SHARED_BOT_DEFAULTS.chiefGroupTriage
  const willUpdateChiefTriage =
    incoming.chiefGroupTriage !== undefined &&
    live.liveChiefGroupTriage === defaultChiefTriage &&
    incoming.chiefGroupTriage !== defaultChiefTriage
  const willUpdateGovernance =
    mode === 'replace'
      ? hasAnyReplaceGovernance
      : (asksAutonomousEscalation && allowAutonomous) ||
        canTightenPolicy ||
        willUpdateTimeout ||
        willUpdateChiefTriage ||
        (incoming.orgTerminology !== undefined && !live.hasCustomTerminology)

  const willUpdateCompanyPolicy =
    incoming.companyModelPolicy !== undefined &&
    (mode === 'replace'
      ? incoming.companyModelPolicy !== null || live.hasCompanyPolicy
      : incoming.companyModelPolicy !== null && !live.hasCompanyPolicy)

  const fabricAndV2 = diffSnapshotModelFabricAndV2(incoming, live, mode)

  return {
    mode,
    departmentsToAdd,
    departmentsToUpdate,
    departmentsToSkip,
    modelOverridesCount: incoming.modelCatalogOverrides?.length ?? 0,
    rulesToAdd,
    rulesToUpdate,
    rulesToSkip,
    shellCommandRuleCount,
    crossHostRuleCount,
    pipelinesToAdd,
    pipelinesToUpdate,
    pipelinesToSkip,
    shellGatePipelineCount,
    remoteSkippedPrivilegedPipelineCount,
    crossHostPipelineCount,
    remoteAgentPipelineCount,
    scheduledPipelineCount,
    a2aPeersToAdd,
    a2aPeersToUpdate,
    a2aPeersToSkip,
    a2aPeersPrivateNetworkCount,
    remoteSkippedA2aPeerCount,
    willUpdateSoul:
      typeof incoming.sharedSoul === 'string' &&
      incoming.sharedSoul.trim().length > 0 &&
      (mode === 'replace' || !live.hasCustomSoul),
    willUpdateMemory,
    memoryFactsToAdd,
    willUpdateGovernance,
    willUpdateCompanyPolicy,
    willUpdateDefaults,
    ...fabricAndV2
  }
}
