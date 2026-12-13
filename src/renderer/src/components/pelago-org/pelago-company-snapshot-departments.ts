// Department tree & department memory import helper for `.pelago.json` company snapshots.
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotImportMode
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  PELAGO_MAX_DEPARTMENT_DEPTH,
  type PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import { departmentDepthOf } from '../../../../shared/ztc-bots/pelago-department-tree'
import {
  isLegacySnapshotRpcError,
  topologicallySortDepartments
} from './pelago-company-snapshot-patch'
import {
  fetchPelagoDepartmentMemory,
  savePelagoDepartmentMemory,
  upsertPelagoDepartment,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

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

export async function importSnapshotDepartments(params: {
  incoming: PelagoCompanySnapshot
  existingDepartments: readonly PelagoDepartmentRecord[]
  hasModelCatalog: boolean
  mode: PelagoSnapshotImportMode
  target: PelagoOrgRpcTarget
}): Promise<{ departmentsApplied: number; snapshotIdToLiveId: Map<string, string> }> {
  const { incoming, existingDepartments, hasModelCatalog, mode, target } = params
  const liveDepts: PelagoDepartmentRecord[] = [...existingDepartments]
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
      dept.modelPolicy !== undefined || (mode === 'replace' && hasModelCatalog)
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
  return { departmentsApplied, snapshotIdToLiveId }
}
