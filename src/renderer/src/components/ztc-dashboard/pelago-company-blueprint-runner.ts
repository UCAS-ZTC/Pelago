// Idempotent topological deployment runner for Pelago 1-click AI Company Blueprints.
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
import type { PelagoCompanyBlueprint } from './pelago-company-blueprints'

type TranslateFn = (
  key: string,
  fallback: string,
  params?: Record<string, string | number>
) => string

export function countBlueprintDeployedUnits(
  blueprint: PelagoCompanyBlueprint,
  existingDepartments: readonly PelagoDepartmentRecord[],
  t: TranslateFn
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
  t: TranslateFn,
  isSameHost: () => boolean
): Promise<{ createdCount: number; skippedCount: number }> {
  // Always read authoritative server state so a null/stale renderer snapshot cannot clobber user edits.
  const freshState = await fetchPelagoOrgState(target)
  const liveDepartments: PelagoDepartmentRecord[] = [...(freshState.departments ?? [])]
  const idBySpecId = new Map<string, string>()
  const existingById = new Map(liveDepartments.map((d) => [d.deptId, d]))
  const existingByName = new Map<string, PelagoDepartmentRecord>()

  // Prefer the shallowest existing department on duplicate localized names to preserve headroom for children.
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
    const localizedName = t(spec.nameKey, spec.nameFallback).trim()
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
      // Retry without `modelPolicy` for paired pre-v0.0.4 remote hosts whose strict Zod schema lacks the field.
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
      // Complete best-effort MEMORY.md seeding for a newly created unit even if user navigates tabs mid-deploy.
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

  return { createdCount, skippedCount }
}
