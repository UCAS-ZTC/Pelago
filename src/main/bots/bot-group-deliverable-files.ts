// Cross-zone linked department deliverable discovery for War Rooms (confined under botsRoot/_departments).
import { resolve } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup } from '../../shared/bots/bot-group'
import {
  isValidPelagoDepartmentId,
  type PelagoDepartmentRecord
} from '../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { botsRootFolder } from './bot-home'
import {
  canonicalPathKey,
  resolveCanonicalDirectory,
  sameCanonicalPath,
  scanConfinedDirectoryFiles,
  type ScannedZoneFile
} from './bot-group-file-scan-core'
import {
  collectAuthorizedDepartmentsForDeliverables,
  pelagoDepartmentDeliverablesDir
} from './pelago-shared-deliverables'

const MAX_WARROOM_DEPARTMENT_ZONES = 6

type DeptScanRuntime = Pick<Partial<OrcaRuntimeService>, 'bots' | 'pelagoOrg'>

function collectLinkedAndMemberDepartments(
  group: Pick<BotGroup, 'id' | 'members'>,
  departments: readonly PelagoDepartmentRecord[],
  bots: readonly Bot[]
): { depts: PelagoDepartmentRecord[]; truncated: boolean } {
  if (departments.length === 0) {
    return { depts: [], truncated: false }
  }
  const byId = new Map(departments.map((dept) => [dept.deptId, dept]))
  const childrenByParent = new Map<string, PelagoDepartmentRecord[]>()
  for (const dept of departments) {
    if (dept.parentDeptId) {
      const list = childrenByParent.get(dept.parentDeptId) ?? []
      list.push(dept)
      childrenByParent.set(dept.parentDeptId, list)
    }
  }

  const chosen: PelagoDepartmentRecord[] = []
  const seen = new Set<string>()
  let truncated = false
  const pushDept = (dept: PelagoDepartmentRecord | undefined) => {
    if (!dept || seen.has(dept.deptId)) {
      return
    }
    if (chosen.length >= MAX_WARROOM_DEPARTMENT_ZONES) {
      truncated = true
      return
    }
    seen.add(dept.deptId)
    chosen.push(dept)
  }

  // 1. Primary: department explicitly linked to this War Room + its descendant sub-departments.
  const linked = departments.find((dept) => dept.linkedGroupId === group.id)
  if (linked) {
    const queue: PelagoDepartmentRecord[] = [linked]
    while (queue.length > 0) {
      const current = queue.shift()!
      if (chosen.length >= MAX_WARROOM_DEPARTMENT_ZONES) {
        if (!seen.has(current.deptId)) {
          truncated = true
        }
        break
      }
      pushDept(current)
      for (const child of childrenByParent.get(current.deptId) ?? []) {
        if (!seen.has(child.deptId)) {
          queue.push(child)
        }
      }
    }
    return { depts: chosen, truncated }
  }

  // 2. Fallback for unlinked cross-department squads: departments of active local member bots.
  const memberIds = new Set(group.members?.map((member) => member.botId) ?? [])
  if (memberIds.size === 0) {
    return { depts: [], truncated: false }
  }
  for (const bot of bots) {
    if (!memberIds.has(bot.id)) {
      continue
    }
    const deptId = normalizeBotOrg(bot).departmentId
    if (deptId) {
      pushDept(byId.get(deptId))
    }
  }
  return { depts: chosen, truncated }
}

export async function listWarRoomDepartmentDeliverableFiles(
  runtime: DeptScanRuntime,
  group: Pick<BotGroup, 'id'> & Partial<Pick<BotGroup, 'members'>>,
  options: {
    sinceMs?: number
    includeFullPath: boolean
    botsRootOverride?: string | null
    /** When provided (e.g. convergence prompt for a dispatcher bot), restrict to departments authorized for that bot. */
    authorizedForBotId?: string
  }
): Promise<{ files: ScannedZoneFile[]; truncated: boolean; anyDirExists: boolean }> {
  if (typeof runtime.pelagoOrg?.listDepartments !== 'function') {
    return { files: [], truncated: false, anyDirExists: false }
  }
  const departments = await runtime.pelagoOrg
    .listDepartments()
    .catch(() => [] as PelagoDepartmentRecord[])
  if (departments.length === 0) {
    return { files: [], truncated: false, anyDirExists: false }
  }
  const bots = runtime.bots?.list?.() ?? []
  const selected = collectLinkedAndMemberDepartments(
    { id: group.id, members: group.members ?? [] },
    departments,
    bots
  )
  let targetDepts = selected.depts
  let truncated = selected.truncated
  if (options.authorizedForBotId) {
    const bot = bots.find((candidate) => candidate.id === options.authorizedForBotId)
    if (!bot) {
      return { files: [], truncated: false, anyDirExists: false }
    }
    const authorizedIds = new Set(
      collectAuthorizedDepartmentsForDeliverables(bot, departments).map((d) => d.deptId)
    )
    targetDepts = targetDepts.filter((dept) => authorizedIds.has(dept.deptId))
  }
  if (targetDepts.length === 0) {
    return { files: [], truncated, anyDirExists: false }
  }

  let realBotsRoot: string | null = null
  try {
    const rawRoot = options.botsRootOverride?.trim() || botsRootFolder()
    realBotsRoot = resolve(await realpathAcrossWslDriveMount(windowsFsPath(resolve(rawRoot))))
  } catch {
    realBotsRoot = null
  }
  if (!realBotsRoot) {
    return { files: [], truncated, anyDirExists: false }
  }

  const allFiles: ScannedZoneFile[] = []
  const seenDirs = new Set<string>()
  let anyDirExists = false

  for (const dept of targetDepts) {
    if (!isValidPelagoDepartmentId(dept.deptId)) {
      continue
    }
    let rawDeliverablesDir: string
    try {
      rawDeliverablesDir = pelagoDepartmentDeliverablesDir(dept.deptId, realBotsRoot)
    } catch {
      continue
    }
    const canonicalDir = await resolveCanonicalDirectory(rawDeliverablesDir, realBotsRoot)
    if (!canonicalDir || sameCanonicalPath(canonicalDir, realBotsRoot)) {
      continue
    }
    const dirKey = canonicalPathKey(canonicalDir)
    if (seenDirs.has(dirKey)) {
      continue
    }
    seenDirs.add(dirKey)
    anyDirExists = true

    const scanned = await scanConfinedDirectoryFiles(canonicalDir, {
      sinceMs: options.sinceMs,
      includeFullPath: options.includeFullPath,
      zone: 'department',
      zoneLabel: dept.name,
      departmentId: dept.deptId
    })
    allFiles.push(...scanned.files)
    if (scanned.truncated) {
      truncated = true
    }
  }

  return { files: allFiles, truncated, anyDirExists }
}
