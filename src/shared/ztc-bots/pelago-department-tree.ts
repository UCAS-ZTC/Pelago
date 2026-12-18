// Pure Department hierarchy invariants, validation, deletion promotion, and tree builder.
import {
  PELAGO_MAX_DEPARTMENT_DEPTH,
  type PelagoDepartmentRecord
} from './pelago-department-schema'
import type { PelagoOrgRole } from './pelago-org-schema'

export type DeptOrgBotLike = {
  id: string
  name: string
  agent?: string
  paused?: boolean
  org?: {
    role?: PelagoOrgRole
    title?: string
    level?: string
    department?: string
    departmentId?: string | null
    managerBotId?: string | null
    authority?: Record<string, boolean | undefined>
  }
}

export type DepartmentTreeNode = {
  department: PelagoDepartmentRecord
  depth: number
  headBotId: string | null
  directMemberBotIds: string[]
  totalBotCount: number
  children: DepartmentTreeNode[]
}

export type DepartmentValidationResult =
  | { ok: true; depth: number }
  | { ok: false; message: string }

function indexDepartments(
  departments: readonly PelagoDepartmentRecord[]
): Map<string, PelagoDepartmentRecord> {
  return new Map(departments.map((dept) => [dept.deptId, dept]))
}

/** Walks upward from `deptId`'s parent to root, guarding against corrupt cycles. */
export function ancestorDepartmentsOf(
  departments: readonly PelagoDepartmentRecord[],
  deptId: string
): PelagoDepartmentRecord[] {
  const byId = indexDepartments(departments)
  const start = byId.get(deptId)
  if (!start) {
    return []
  }
  const chain: PelagoDepartmentRecord[] = []
  const seen = new Set<string>([deptId])
  let cursor = start.parentDeptId
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor)
    const parent = byId.get(cursor)
    if (!parent) {
      break
    }
    chain.push(parent)
    cursor = parent.parentDeptId
  }
  return chain
}

export function departmentDepthOf(
  departments: readonly PelagoDepartmentRecord[],
  deptId: string
): number {
  return ancestorDepartmentsOf(departments, deptId).length + 1
}

export function listSubtreeDepartmentIds(
  departments: readonly PelagoDepartmentRecord[],
  rootDeptId: string
): string[] {
  const result: string[] = []
  const queue = departments
    .filter((dept) => dept.parentDeptId === rootDeptId)
    .map((dept) => dept.deptId)
  const seen = new Set<string>([rootDeptId])
  while (queue.length > 0) {
    const current = queue.shift()!
    if (seen.has(current)) {
      continue
    }
    seen.add(current)
    result.push(current)
    for (const child of departments) {
      if (child.parentDeptId === current && !seen.has(child.deptId)) {
        queue.push(child.deptId)
      }
    }
  }
  return result
}

function computeDepartmentSubtreeHeight(
  departments: readonly PelagoDepartmentRecord[],
  rootDeptId: string
): number {
  const seen = new Set<string>([rootDeptId])
  const walk = (id: string): number => {
    let best = 0
    for (const child of departments) {
      if (child.parentDeptId === id && !seen.has(child.deptId)) {
        seen.add(child.deptId)
        best = Math.max(best, 1 + walk(child.deptId))
      }
    }
    return best
  }
  return walk(rootDeptId)
}

export function validateDepartmentUpsert(
  departments: readonly PelagoDepartmentRecord[],
  bots: readonly DeptOrgBotLike[],
  candidate: {
    deptId?: string | null
    name: string
    parentDeptId?: string | null
    headBotId?: string | null
  }
): DepartmentValidationResult {
  if (!candidate.name.trim()) {
    return { ok: false, message: 'Department name cannot be empty.' }
  }
  const byId = indexDepartments(departments)
  const selfId = candidate.deptId?.trim() || null
  const parentId = candidate.parentDeptId?.trim() || null
  const headId = candidate.headBotId?.trim() || null

  if (headId) {
    const headBot = bots.find((bot) => bot.id === headId)
    if (!headBot) {
      return { ok: false, message: `Department head bot not found: ${headId}` }
    }
    if ((headBot.org?.role ?? 'member') === 'chief') {
      return {
        ok: false,
        message: `Cannot assign Chief "${headBot.name}" as a department head.`
      }
    }
  }
  if (!parentId) {
    return { ok: true, depth: 1 }
  }
  if (selfId && parentId === selfId) {
    return { ok: false, message: 'A department cannot report to itself.' }
  }
  if (!byId.has(parentId)) {
    return { ok: false, message: `Parent department not found: ${parentId}` }
  }
  if (selfId && listSubtreeDepartmentIds(departments, selfId).includes(parentId)) {
    return { ok: false, message: 'Department hierarchy would create a cycle.' }
  }
  const subtreeHeight = selfId ? computeDepartmentSubtreeHeight(departments, selfId) : 0
  const nextDepth = departmentDepthOf(departments, parentId) + 1
  if (nextDepth + subtreeHeight > PELAGO_MAX_DEPARTMENT_DEPTH) {
    return {
      ok: false,
      message: `Department depth would reach ${nextDepth + subtreeHeight}, exceeding maximum ${PELAGO_MAX_DEPARTMENT_DEPTH}.`
    }
  }
  return { ok: true, depth: nextDepth }
}

/** Promotes child departments to the deleted department's parent so no dangling FK remains. */
export function planDepartmentDeletePromotions(
  departments: readonly PelagoDepartmentRecord[],
  deletedDeptId: string
): { deptId: string; nextParentDeptId: string | null }[] {
  const deleted = departments.find((dept) => dept.deptId === deletedDeptId)
  const fallback =
    deleted?.parentDeptId && deleted.parentDeptId !== deletedDeptId ? deleted.parentDeptId : null
  return departments
    .filter((dept) => dept.parentDeptId === deletedDeptId)
    .map((child) => ({ deptId: child.deptId, nextParentDeptId: fallback }))
}

export function resolveDepartmentBySelector(
  departments: readonly PelagoDepartmentRecord[],
  selector: string
): PelagoDepartmentRecord | null {
  const trimmed = selector.trim()
  if (!trimmed) {
    return null
  }
  const lower = trimmed.toLowerCase()
  return (
    departments.find((dept) => dept.deptId === trimmed) ??
    departments.find((dept) => dept.name.trim().toLowerCase() === lower) ??
    null
  )
}

/** Collects all distinct bot IDs belonging directly to a department (head + assigned members). */
export function listDepartmentDirectBotIds(
  department: PelagoDepartmentRecord,
  bots: readonly DeptOrgBotLike[]
): string[] {
  const ids = new Set<string>()
  const byId = new Set(bots.map((bot) => bot.id))
  if (department.headBotId && byId.has(department.headBotId)) {
    ids.add(department.headBotId)
  }
  for (const bot of bots) {
    if (bot.org?.departmentId === department.deptId) {
      ids.add(bot.id)
    }
  }
  return [...ids]
}

export function buildDepartmentTreeNodes(
  departments: readonly PelagoDepartmentRecord[],
  bots: readonly DeptOrgBotLike[]
): { roots: DepartmentTreeNode[]; unassignedBotIds: string[] } {
  const deptById = indexDepartments(departments)
  const sortDepts = (list: readonly PelagoDepartmentRecord[]) =>
    [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
  const assignedSet = new Set<string>()
  const byBotId = new Map(bots.map((bot) => [bot.id, bot]))

  const visited = new Set<string>()
  const build = (
    dept: PelagoDepartmentRecord,
    depth: number
  ): { node: DepartmentTreeNode; subtreeBots: Set<string> } => {
    visited.add(dept.deptId)
    const headBotId = dept.headBotId && byBotId.has(dept.headBotId) ? dept.headBotId : null
    const subtreeBots = new Set<string>()
    if (headBotId) {
      assignedSet.add(headBotId)
      subtreeBots.add(headBotId)
    }
    const directMemberBotIds = bots
      .filter(
        (bot) =>
          bot.org?.departmentId === dept.deptId &&
          bot.id !== headBotId &&
          (bot.org?.role ?? 'member') !== 'chief'
      )
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((bot) => {
        assignedSet.add(bot.id)
        subtreeBots.add(bot.id)
        return bot.id
      })
    const builtChildren = sortDepts(
      departments.filter(
        (candidate) => !visited.has(candidate.deptId) && candidate.parentDeptId === dept.deptId
      )
    ).map((child) => build(child, depth + 1))
    for (const entry of builtChildren) {
      for (const botId of entry.subtreeBots) {
        subtreeBots.add(botId)
      }
    }
    return {
      node: {
        department: dept,
        depth,
        headBotId,
        directMemberBotIds,
        totalBotCount: subtreeBots.size,
        children: builtChildren.map((entry) => entry.node)
      },
      subtreeBots
    }
  }

  const roots = sortDepts(
    departments.filter(
      (dept) =>
        !dept.parentDeptId || !deptById.has(dept.parentDeptId) || dept.parentDeptId === dept.deptId
    )
  ).map((dept) => build(dept, 1).node)
  for (const dept of sortDepts(departments)) {
    if (!visited.has(dept.deptId)) {
      roots.push(build(dept, 1).node)
    }
  }
  const unassignedBotIds = bots
    .filter((bot) => !assignedSet.has(bot.id) && (bot.org?.role ?? 'member') !== 'chief')
    .map((bot) => bot.id)
  return { roots, unassignedBotIds }
}
