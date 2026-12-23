// Idempotent topological deployment runner for Pelago 1-click AI Company Blueprints (+ optional starter roles).
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import {
  PELAGO_MAX_DEPARTMENT_DEPTH,
  type PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import { departmentDepthOf } from '../../../../shared/ztc-bots/pelago-department-tree'
import {
  fetchPelagoDepartmentMemory,
  fetchPelagoOrgState,
  savePelagoDepartmentMemory,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from '../pelago-org/pelago-org-client'
import {
  deployBlueprintStarterRoles,
  type BlueprintTranslateFn
} from './pelago-blueprint-role-deployer'
import { deployBlueprintStarterPipelines } from './pelago-blueprint-pipeline-deployer'
import {
  isWorkspaceAwareBlueprint,
  resolvePrimaryBlueprintWorkspace,
  type BlueprintPrimaryWorkspace
} from './pelago-blueprint-context'
import type { PelagoCompanyBlueprint } from './pelago-company-blueprints'

export {
  findMatchingStarterBot,
  isStarterRoleAlreadyPresent
} from './pelago-blueprint-role-deployer'

export type BlueprintDeployResult = {
  createdCount: number
  skippedCount: number
  createdBotsCount: number
  skippedBotsCount: number
  createdPipelinesCount: number
  skippedPipelinesCount: number
  deployedPipelineIds: string[]
  boundWorkspaceName: string | null
  boundWorktreeId: string | null
}

export function countBlueprintDeployedUnits(
  blueprint: PelagoCompanyBlueprint,
  existingDepartments: readonly PelagoDepartmentRecord[],
  t: BlueprintTranslateFn
): { matched: number; total: number } {
  const existingIds = new Set(existingDepartments.map((d) => d.deptId))
  const existingNames = new Set(existingDepartments.map((d) => d.name.trim().toLowerCase()))
  let matched = 0
  for (const spec of blueprint.departments) {
    if (
      existingIds.has(spec.deptId) ||
      existingNames.has(t(spec.nameKey, spec.nameFallback).trim().toLowerCase())
    ) {
      matched += 1
    }
  }
  return { matched, total: blueprint.departments.length }
}

/** Fetches fresh host departments before creating missing blueprint units; never overwrites user edits. */
export async function applyPelagoCompanyBlueprint(
  blueprint: PelagoCompanyBlueprint,
  target: PelagoOrgRpcTarget,
  t: BlueprintTranslateFn,
  isSameHost: () => boolean,
  options?: {
    createStarterRoles?: boolean
    createStarterPipelines?: boolean
    hostId?: ExecutionHostId
    primaryWorkspace?: BlueprintPrimaryWorkspace | null
  }
): Promise<BlueprintDeployResult> {
  const shouldFetchBots = Boolean(
    options?.hostId &&
      (options?.createStarterRoles || options?.createStarterPipelines !== false)
  )
  const [freshState, botsRes] = await Promise.all([
    fetchPelagoOrgState(target),
    shouldFetchBots
      ? callRuntimeRpc<{ bots: Bot[]; botsEnabled?: boolean }>(target, 'bots.list', {})
      : Promise.resolve(null)
  ])
  if (botsRes?.botsEnabled === false) {
    throw new Error(
      t('pelago.blueprints.botsDisabledError', 'AI employees are disabled on this host.')
    )
  }
  const liveDepartments: PelagoDepartmentRecord[] = [...(freshState.departments ?? [])]
  const idBySpecId = new Map<string, string>()
  const existingById = new Map(liveDepartments.map((d) => [d.deptId, d]))
  const existingByName = new Map<string, PelagoDepartmentRecord>()

  for (const dept of liveDepartments) {
    const key = dept.name.trim().toLowerCase()
    const prev = existingByName.get(key)
    if (
      !prev ||
      departmentDepthOf(liveDepartments, dept.deptId) <
        departmentDepthOf(liveDepartments, prev.deptId)
    ) {
      existingByName.set(key, dept)
    }
  }

  let createdCount = 0
  let skippedCount = 0
  for (const spec of blueprint.departments) {
    if (!isSameHost()) {
      break
    }
    const localizedName = sliceAtCodeUnitLimit(t(spec.nameKey, spec.nameFallback).trim(), 48)
    const match =
      existingById.get(spec.deptId) ?? existingByName.get(localizedName.toLowerCase()) ?? null
    if (match) {
      idBySpecId.set(spec.deptId, match.deptId)
      skippedCount += 1
      continue
    }
    const candidateParentId = spec.parentDeptId ? (idBySpecId.get(spec.parentDeptId) ?? null) : null
    const resolvedParentId =
      candidateParentId &&
      departmentDepthOf(liveDepartments, candidateParentId) < PELAGO_MAX_DEPARTMENT_DEPTH
        ? candidateParentId
        : null
    const basePayload = {
      deptId: spec.deptId,
      name: localizedName,
      kind: spec.kind,
      parentDeptId: resolvedParentId,
      accentToken: spec.accentToken,
      sortOrder: spec.sortOrder,
      autoSyncChannel: true,
      charter: t(spec.charterKey, spec.charterFallback).trim()
    }
    let res: Awaited<ReturnType<typeof upsertPelagoDepartment>>
    try {
      res = await upsertPelagoDepartment(
        spec.modelPolicy ? { ...basePayload, modelPolicy: spec.modelPolicy } : basePayload,
        target
      )
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (spec.modelPolicy && /modelPolicy|unrecognized_key|invalid_argument/i.test(msg)) {
        res = await upsertPelagoDepartment(basePayload, target)
      } else {
        throw error
      }
    }
    const createdId = res.department?.deptId ?? spec.deptId
    if (res.department) {
      liveDepartments.push(res.department)
      existingById.set(createdId, res.department)
    }
    idBySpecId.set(spec.deptId, createdId)
    createdCount += 1
    if (spec.memorySeedKey && spec.memorySeedFallback) {
      try {
        const current = await fetchPelagoDepartmentMemory(createdId, target)
        if (!current.text.trim()) {
          await savePelagoDepartmentMemory(
            { deptId: createdId, text: t(spec.memorySeedKey, spec.memorySeedFallback) },
            target
          )
        }
      } catch {
        // Non-fatal: department creation itself already succeeded.
      }
    }
  }

  let createdBotsCount = 0
  let skippedBotsCount = 0
  let liveBots: Bot[] = [...(botsRes?.bots ?? [])]
  let botIdByRoleId: Record<string, string> = {}
  if (botsRes && options?.createStarterRoles && options.hostId && isSameHost()) {
    const botRes = await deployBlueprintStarterRoles({
      blueprint,
      hostId: options.hostId,
      target,
      serverBots: botsRes.bots,
      idBySpecId,
      existingById,
      t,
      isSameHost
    })
    createdBotsCount = botRes.createdBotsCount
    skippedBotsCount = botRes.skippedBotsCount
    liveBots = botRes.liveBots
    botIdByRoleId = botRes.botIdByRoleId
  }

  let createdPipelinesCount = 0
  let skippedPipelinesCount = 0
  let deployedPipelineIds: string[] = []
  const rawWorkspace =
    options?.primaryWorkspace !== undefined
      ? options.primaryWorkspace
      : resolvePrimaryBlueprintWorkspace(options?.hostId)
  const primaryWorkspace = isWorkspaceAwareBlueprint(blueprint.id) ? rawWorkspace : null
  const departmentNames = blueprint.departments.map((spec) =>
    t(spec.nameKey, spec.nameFallback).trim()
  )
  if (options?.createStarterPipelines !== false && isSameHost()) {
    const pipeRes = await deployBlueprintStarterPipelines({
      blueprint,
      target,
      liveBots,
      botIdByRoleId,
      idBySpecId,
      departmentNames,
      primaryWorkspace,
      t,
      isSameHost
    })
    createdPipelinesCount = pipeRes.createdPipelinesCount
    skippedPipelinesCount = pipeRes.skippedPipelinesCount
    deployedPipelineIds = pipeRes.deployedPipelineIds
  }

  const workspaceBoundToNewPipeline = Boolean(primaryWorkspace && createdPipelinesCount > 0)
  return {
    createdCount,
    skippedCount,
    createdBotsCount,
    skippedBotsCount,
    createdPipelinesCount,
    skippedPipelinesCount,
    deployedPipelineIds,
    boundWorkspaceName: workspaceBoundToNewPipeline ? (primaryWorkspace?.name ?? null) : null,
    boundWorktreeId: workspaceBoundToNewPipeline ? (primaryWorkspace?.worktreeId ?? null) : null
  }
}
