// Read-only host department loader from `pelago-org.sqlite` for Pelago Direct turns.
import { access } from 'node:fs/promises'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { listDepartmentRows } from '../bots/pelago-org/pelago-department-queries'
import { pelagoOrgStoreFile } from '../bots/pelago-org/pelago-org-ops'
import { isENOENT } from '../filesystem/local-file-io/filesystem-path-containment'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import SyncDatabase, { isSqliteAvailable } from '../sqlite/sync-database'

/**
 * Best-effort read-only load of persisted departments from `pelago-org.sqlite` when no runtime
 * `listDepartments` callback was injected. Never creates the DB if absent; treats ONLY `ENOENT`
 * as absent (`unavailable: false`) and fails closed (`unavailable: true`) on all other errors.
 */
export async function readPelagoDirectHostDepartments(options?: {
  dbPath?: string
  checkAccess?: (path: string) => Promise<void>
}): Promise<{
  departments: PelagoDepartmentRecord[]
  unavailable: boolean
}> {
  if (!options?.dbPath && !hasAppEnvironment()) {
    return { departments: [], unavailable: false }
  }
  if (!isSqliteAvailable()) {
    return { departments: [], unavailable: false }
  }
  const dbPath = options?.dbPath ?? pelagoOrgStoreFile(getProfileUserDataPath())
  const checkAccess = options?.checkAccess ?? ((p: string) => access(p))
  try {
    await checkAccess(dbPath)
  } catch (error) {
    if (isENOENT(error)) {
      return { departments: [], unavailable: false }
    }
    return { departments: [], unavailable: true }
  }
  let db: SyncDatabase | null = null
  try {
    db = new SyncDatabase(dbPath, { readonly: true, fileMustExist: true, timeout: 2_000 })
    const tableExists = db
      .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pelago_departments'")
      .get()
    if (!tableExists) {
      return { departments: [], unavailable: false }
    }
    return { departments: listDepartmentRows(db), unavailable: false }
  } catch {
    return { departments: [], unavailable: true }
  } finally {
    try {
      db?.close()
    } catch {
      // Ignore secondary close error.
    }
  }
}

export async function resolveTurnDepartments(
  hasBot: boolean,
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
): Promise<{ departments: readonly PelagoDepartmentRecord[]; unavailable: boolean }> {
  if (!hasBot) {
    return { departments: [], unavailable: false }
  }
  if (listDepartments) {
    try {
      return { departments: await listDepartments(), unavailable: false }
    } catch {
      return { departments: [], unavailable: true }
    }
  }
  return readPelagoDirectHostDepartments()
}
