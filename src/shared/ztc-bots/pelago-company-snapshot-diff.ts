// Pure dry-run diff preview comparing a validated `.pelago.json` snapshot against live host state.
import { parseBotMemoryFacts } from '../bot-memory-lines'
import {
  pipelineContainsRemoteAgent,
  pipelineContainsShellGate,
  pipelineContainsWriteFileSink
} from './pelago-pipeline-ast-checks'
import {
  diffSnapshotModelFabricAndV2,
  type SnapshotLiveFabricAndV2State
} from './pelago-company-snapshot-diff-v2'
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotEventRule,
  PelagoSnapshotImportMode
} from './pelago-company-snapshot-schema'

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
  remoteAgentPipelineCount: number
  scheduledPipelineCount: number
  a2aPeersToAdd: number
  a2aPeersToUpdate: number
  a2aPeersToSkip: number
  a2aPeersPrivateNetworkCount: number
  willUpdateSoul: boolean
  willUpdateMemory: boolean
  memoryFactsToAdd: number
  sharedTopicsToAdd: number
  sharedTopicsToUpdate: number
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

/** Counts event rules referencing machine-local bot or automation IDs that may require re-binding on another host. */
export function countCrossHostRules(rules: readonly PelagoSnapshotEventRule[] | undefined): number {
  if (!rules) {
    return 0
  }
  return rules.filter((rule) =>
    rule.routes.some(
      (route) =>
        route.action.kind === 'wake_bot' ||
        route.action.kind === 'run_automation' ||
        (route.action.kind === 'upsert_card' && Boolean(route.action.ownerBotId))
    )
  ).length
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
    definedDefaultKeys?: ReadonlySet<string>
    pipelineIds?: ReadonlySet<string>
    pipelineNamesLower?: ReadonlySet<string>
    liveA2aPeerIds?: ReadonlySet<string>
  } & SnapshotLiveFabricAndV2State,
  mode: PelagoSnapshotImportMode,
  includeShellRules = false
): PelagoSnapshotDiffSummary {
  let departmentsToAdd = 0
  let departmentsToUpdate = 0
  let departmentsToSkip = 0
  for (const dept of incoming.departments ?? []) {
    const exists =
      live.departmentIds.has(dept.deptId) ||
      live.departmentNamesLower.has(dept.name.trim().toLowerCase())
    if (!exists) {
      departmentsToAdd += 1
    } else if (mode === 'replace') {
      departmentsToUpdate += 1
    } else {
      departmentsToSkip += 1
    }
  }

  const shellCommandRuleCount = countShellCommandRules(incoming.eventRules)
  const crossHostRuleCount = countCrossHostRules(incoming.eventRules)
  let rulesToAdd = 0
  let rulesToUpdate = 0
  let rulesToSkip = 0
  for (const rule of incoming.eventRules ?? []) {
    const hasShell = rule.routes.some((route) => route.action.kind === 'run_command')
    if (hasShell && !includeShellRules) {
      rulesToSkip += 1
      continue
    }
    const exists =
      (rule.id !== undefined && live.ruleIds.has(rule.id)) ||
      live.ruleNamesLower.has(rule.name.trim().toLowerCase())
    if (!exists) {
      rulesToAdd += 1
    } else if (mode === 'replace') {
      rulesToUpdate += 1
    } else {
      rulesToSkip += 1
    }
  }

  let shellGatePipelineCount = 0
  let remoteAgentPipelineCount = 0
  let scheduledPipelineCount = 0
  let pipelinesToAdd = 0
  let pipelinesToUpdate = 0
  let pipelinesToSkip = 0
  for (const pipe of incoming.pipelines ?? []) {
    if (pipelineContainsRemoteAgent(pipe.rootNode)) {
      remoteAgentPipelineCount += 1
    }
    if (pipe.schedule) {
      scheduledPipelineCount += 1
    }
    const hasPrivilegedHostWriteOrShell =
      pipelineContainsShellGate(pipe.rootNode) || pipelineContainsWriteFileSink(pipe.rootNode)
    if (hasPrivilegedHostWriteOrShell) {
      shellGatePipelineCount += 1
      if (!includeShellRules) {
        pipelinesToSkip += 1
        continue
      }
    }
    const exists =
      (pipe.pipelineId !== undefined && Boolean(live.pipelineIds?.has(pipe.pipelineId))) ||
      Boolean(live.pipelineNamesLower?.has(pipe.name.trim().toLowerCase()))
    if (!exists) {
      pipelinesToAdd += 1
    } else if (mode === 'replace') {
      pipelinesToUpdate += 1
    } else {
      pipelinesToSkip += 1
    }
  }
  let a2aPeersToAdd = 0
  let a2aPeersToUpdate = 0
  let a2aPeersToSkip = 0
  let a2aPeersPrivateNetworkCount = 0
  for (const peer of incoming.a2aPeers ?? []) {
    const exists = live.liveA2aPeerIds?.has(peer.peerId) ?? false
    const willApply = !exists || mode === 'replace'
    if (!exists) {
      a2aPeersToAdd += 1
    } else if (mode === 'replace') {
      a2aPeersToUpdate += 1
    } else {
      a2aPeersToSkip += 1
    }
    if (willApply && peer.allowPrivateNetwork === true) {
      a2aPeersPrivateNetworkCount += 1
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
  const willUpdateDefaults =
    defaultEntries.length > 0 &&
    (mode === 'replace' ||
      defaultEntries.some(([key]) => !(live.definedDefaultKeys?.has(key) ?? false)))

  const hasAnyGovernance =
    incoming.governancePolicy !== undefined ||
    incoming.defaultDelegationTimeoutMinutes !== undefined ||
    incoming.chiefGroupTriage !== undefined ||
    incoming.orgTerminology !== undefined
  const willUpdateGovernance =
    mode === 'replace'
      ? hasAnyGovernance
      : incoming.orgTerminology !== undefined && !live.hasCustomTerminology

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
    remoteAgentPipelineCount,
    scheduledPipelineCount,
    a2aPeersToAdd,
    a2aPeersToUpdate,
    a2aPeersToSkip,
    a2aPeersPrivateNetworkCount,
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
