// Best-effort read-only loader for org department hierarchy (used by FinOps subtree aggregation & headBotId attribution).
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import SyncDatabase, { isSqliteAvailable } from '../../sqlite/sync-database'
import { listDepartmentRows } from '../pelago-org/pelago-department-queries'
import { pelagoOrgStoreFile } from '../pelago-org/pelago-org-ops'

let registeredDepartmentsReader: (() => readonly PelagoDepartmentRecord[]) | null = null

/** Registers an in-memory department list reader (primarily for tests & runtime wiring). */
export function registerModelRoutingDepartmentsReader(
  reader: (() => readonly PelagoDepartmentRecord[]) | null
): void {
  registeredDepartmentsReader = reader
}

/** Synchronously collects `rootDeptId` and all descendant department IDs (cycle-safe). */
export function collectSubtreeDepartmentIds(
  departments: readonly PelagoDepartmentRecord[],
  rootDeptId: string
): string[] {
  const result = new Set<string>([rootDeptId])
  let expanded = true
  while (expanded) {
    expanded = false
    for (const dept of departments) {
      if (dept.parentDeptId && result.has(dept.parentDeptId) && !result.has(dept.deptId)) {
        result.add(dept.deptId)
        expanded = true
      }
    }
  }
  return [...result]
}

/** Reads persisted org departments read-only without creating files; returns `[]` when absent. */
export function readOrgDepartmentsReadOnly(): readonly PelagoDepartmentRecord[] {
  if (registeredDepartmentsReader) {
    try {
      return registeredDepartmentsReader()
    } catch {
      return []
    }
  }
  if (!hasAppEnvironment() || !isSqliteAvailable()) {
    return []
  }
  let db: SyncDatabase | null = null
  try {
    const dbPath = pelagoOrgStoreFile(getProfileUserDataPath())
    db = new SyncDatabase(dbPath, { readonly: true, fileMustExist: true, timeout: 1_000 })
    const exists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pelago_departments'")
      .get()
    if (!exists) {
      return []
    }
    return listDepartmentRows(db)
  } catch {
    return []
  } finally {
    try {
      db?.close()
    } catch {
      // Ignore secondary close error.
    }
  }
}

/** Resolves the department ID for a bot that is assigned via `dept.headBotId` when `org.departmentId` is unset. */
export function resolveDepartmentIdForHeadBot(
  botId: string,
  departments?: readonly PelagoDepartmentRecord[]
): string | null {
  const list = departments ?? readOrgDepartmentsReadOnly()
  return list.find((d) => d.headBotId === botId)?.deptId ?? null
}
