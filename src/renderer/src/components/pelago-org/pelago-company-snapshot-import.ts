// Dry-run diff preview and fail-closed ownerOnly RPC applier for `.pelago.json` company snapshots.
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import {
  computePelagoSnapshotDiff,
  type PelagoCompanySnapshot,
  type PelagoSnapshotDiffSummary,
  type PelagoSnapshotImportMode
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  PELAGO_MAX_DEPARTMENT_DEPTH,
  type PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import { departmentDepthOf } from '../../../../shared/ztc-bots/pelago-department-tree'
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
  isLegacyPipelinesRpcError,
  listPelagoPipelines
} from '@/components/pelago-pipelines/pelago-pipelines-client'
import { importSnapshotPipelinesToHost } from './pelago-company-snapshot-pipelines'
import {
  applySharedMemoryImport,
  importSnapshotModelFabricProviders,
  importSnapshotModelFabricRouteGroups,
  importSnapshotModelRegistry,
  isLegacySnapshotRpcError,
  pickDefaultsPatch,
  readDefinedDefaultKeys,
  topologicallySortDepartments
} from './pelago-company-snapshot-patch'
import {
  fetchPelagoDepartmentMemory,
  fetchPelagoOrgState,
  savePelagoDepartmentMemory,
  savePelagoGovernanceSettings,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

export { isLegacySnapshotRpcError } from './pelago-company-snapshot-patch'

async function fetchLiveSnapshotState(target: PelagoOrgRpcTarget) {
  const [orgState, sharedHub, modelCatalog, rulesRes, modelFabricRes, pipelinesRes] =
    await Promise.all([
      fetchPelagoOrgState(target),
      readZtcSharedHub(target),
      fetchPelagoModelCatalog({ includeExcluded: true }, target).catch((err: unknown) => {
        if (isLegacySnapshotRpcError(err)) {
          return null
        }
        throw err
      }),
      listZtcEventRules(target).catch((err: unknown): { rules: ZtcEventRule[] } => {
        if (isLegacySnapshotRpcError(err)) {
          return { rules: [] }
        }
        throw err
      }),
      listModelFabricProviders(target).catch((err: unknown) => {
        if (isLegacySnapshotRpcError(err)) {
          return null
        }
        throw err
      }),
      listPelagoPipelines(target, false).catch((err: unknown) => {
        if (isLegacyPipelinesRpcError(err) || isLegacySnapshotRpcError(err)) {
          return { pipelines: [] }
        }
        throw err
      })
    ])
  return { orgState, sharedHub, modelCatalog, rulesRes, modelFabricRes, pipelinesRes }
}

export async function previewPelagoSnapshotImport(
  incoming: PelagoCompanySnapshot,
  target: PelagoOrgRpcTarget,
  mode: PelagoSnapshotImportMode,
  includeShellRules: boolean
): Promise<PelagoSnapshotDiffSummary> {
  const { orgState, sharedHub, modelCatalog, rulesRes, modelFabricRes, pipelinesRes } =
    await fetchLiveSnapshotState(target)
  const liveDepts = orgState.departments ?? []
  const liveProviders = modelFabricRes?.providers ?? []
  const livePipelines = pipelinesRes.pipelines
  const existingFacts = parseBotMemoryFacts(sharedHub.memory).map((f) => f.text.trim())
  return computePelagoSnapshotDiff(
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
      hasCustomTerminology: Boolean(orgState.orgTerminology),
      definedDefaultKeys: readDefinedDefaultKeys(sharedHub.defaults),
      supportsModelFabric: modelFabricRes !== null,
      liveProviderIds: new Set(liveProviders.map((p) => p.id)),
      liveProviderIdsWithKeys: new Set(
        liveProviders.filter((p) => p.keys.some((k) => k.enabled)).map((p) => p.id)
      ),
      liveRouteGroupIds: new Set((modelFabricRes?.routeGroups ?? []).map((g) => g.id))
    },
    mode,
    includeShellRules
  )
}

async function syncDepartmentMemory(
  deptId: string,
  memory: string | undefined,
  mode: PelagoSnapshotImportMode,
  target: PelagoOrgRpcTarget
): Promise<void> {
  if (typeof memory !== 'string' || !memory.trim()) {
    return
  }
  const currentMem = await fetchPelagoDepartmentMemory(deptId, target).catch((err: unknown) => {
    if (isLegacySnapshotRpcError(err)) {
      return { deptId, text: '' }
    }
    throw err
  })
  if (mode === 'replace' || !currentMem.text.trim()) {
    await savePelagoDepartmentMemory({ deptId, text: memory }, target)
  }
}

export async function applyPelagoSnapshotImport(params: {
  incoming: PelagoCompanySnapshot
  target: PelagoOrgRpcTarget
  mode: PelagoSnapshotImportMode
  includeShellRules: boolean
  includePrivateNetwork?: boolean
}): Promise<{
  departmentsApplied: number
  rulesApplied: number
  pipelinesApplied: number
  factsAdded: number
  providersApplied: number
  providersSkippedLegacy: number
  routeGroupsApplied: number
  routeGroupsSkippedLegacy: number
}> {
  const { incoming, target, mode, includeShellRules, includePrivateNetwork = false } = params
  const { orgState, sharedHub, modelCatalog, rulesRes, modelFabricRes } =
    await fetchLiveSnapshotState(target)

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

  const governancePatch =
    mode === 'replace'
      ? {
          ...(incoming.governancePolicy !== undefined
            ? { governancePolicy: incoming.governancePolicy }
            : {}),
          ...(incoming.defaultDelegationTimeoutMinutes !== undefined
            ? { defaultDelegationTimeoutMinutes: incoming.defaultDelegationTimeoutMinutes }
            : {}),
          ...(incoming.chiefGroupTriage !== undefined
            ? { chiefGroupTriage: incoming.chiefGroupTriage }
            : {}),
          ...(incoming.orgTerminology !== undefined
            ? { orgTerminology: incoming.orgTerminology }
            : {})
        }
      : incoming.orgTerminology !== undefined && !orgState.orgTerminology
        ? { orgTerminology: incoming.orgTerminology }
        : {}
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

  const liveDepts: PelagoDepartmentRecord[] = [...(orgState.departments ?? [])]
  const liveById = new Map(liveDepts.map((d) => [d.deptId, d]))
  const liveByName = new Map<string, PelagoDepartmentRecord>()
  for (const d of liveDepts) {
    const key = d.name.trim().toLowerCase()
    const prev = liveByName.get(key)
    if (
      !prev ||
      departmentDepthOf(liveDepts, d.deptId) < departmentDepthOf(liveDepts, prev.deptId)
    ) {
      liveByName.set(key, d)
    }
  }
  const snapshotIdToLiveId = new Map<string, string>()
  let departmentsApplied = 0
  for (const dept of topologicallySortDepartments(incoming.departments ?? [])) {
    const match =
      liveById.get(dept.deptId) ?? liveByName.get(dept.name.trim().toLowerCase()) ?? null
    if (match && mode === 'merge') {
      snapshotIdToLiveId.set(dept.deptId, match.deptId)
      await syncDepartmentMemory(match.deptId, dept.memory, 'merge', target)
      continue
    }
    const targetDeptId = match ? match.deptId : dept.deptId
    const mappedParent = dept.parentDeptId
      ? (snapshotIdToLiveId.get(dept.parentDeptId) ?? null)
      : null
    const safeParentId =
      mappedParent &&
      mappedParent !== targetDeptId &&
      departmentDepthOf(liveDepts, mappedParent) < PELAGO_MAX_DEPARTMENT_DEPTH
        ? mappedParent
        : null
    const baseDeptPayload = {
      deptId: targetDeptId,
      name: dept.name,
      kind: dept.kind,
      kindLabel: mode === 'replace' ? (dept.kindLabel ?? null) : dept.kindLabel,
      parentDeptId: safeParentId,
      accentToken: dept.accentToken,
      sortOrder: dept.sortOrder,
      ...(dept.autoSyncChannel !== undefined ? { autoSyncChannel: dept.autoSyncChannel } : {}),
      charter: mode === 'replace' ? (dept.charter ?? null) : dept.charter
    }
    const wantsModelPolicyField =
      dept.modelPolicy !== undefined || (mode === 'replace' && modelCatalog !== null)
    const deptPayload = wantsModelPolicyField
      ? { ...baseDeptPayload, modelPolicy: dept.modelPolicy ?? null }
      : baseDeptPayload
    const res = await upsertPelagoDepartment(deptPayload, target).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err)
      const legacyFieldErr =
        isLegacySnapshotRpcError(err) || /(?:unrecognized|unknown)\s+key.*modelPolicy/i.test(msg)
      if (wantsModelPolicyField && dept.modelPolicy == null && legacyFieldErr) {
        return upsertPelagoDepartment(baseDeptPayload, target)
      }
      throw err
    })
    const savedId = res.department?.deptId ?? targetDeptId
    snapshotIdToLiveId.set(dept.deptId, savedId)
    if (res.department) {
      liveById.set(savedId, res.department)
      const existingIdx = liveDepts.findIndex((item) => item.deptId === savedId)
      if (existingIdx !== -1) {
        liveDepts[existingIdx] = res.department
      } else {
        liveDepts.push(res.department)
      }
    }
    departmentsApplied += 1
    await syncDepartmentMemory(savedId, dept.memory, mode, target)
  }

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
    target
  })

  return {
    departmentsApplied,
    rulesApplied,
    pipelinesApplied,
    factsAdded,
    providersApplied: providerImport.applied,
    providersSkippedLegacy: providerImport.skippedLegacy,
    routeGroupsApplied: routeGroupImport.applied,
    routeGroupsSkippedLegacy: routeGroupImport.skippedLegacy
  }
}
