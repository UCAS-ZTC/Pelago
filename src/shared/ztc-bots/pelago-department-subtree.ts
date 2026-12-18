// Shared helper to collect all distinct bot IDs belonging to a department and its descendant subtree.
import type { PelagoDepartmentRecord } from './pelago-department-schema'
import {
  listDepartmentDirectBotIds,
  listSubtreeDepartmentIds,
  type DeptOrgBotLike
} from './pelago-department-tree'

export function listDepartmentSubtreeBotIds(
  department: PelagoDepartmentRecord,
  allDepartments: readonly PelagoDepartmentRecord[],
  bots: readonly DeptOrgBotLike[]
): string[] {
  const deptById = new Map(allDepartments.map((entry) => [entry.deptId, entry]))
  const subtreeIds = [
    department.deptId,
    ...listSubtreeDepartmentIds(allDepartments, department.deptId)
  ]
  const botIds = new Set<string>()
  for (const id of subtreeIds) {
    const node = id === department.deptId ? department : deptById.get(id)
    if (!node) {
      continue
    }
    for (const botId of listDepartmentDirectBotIds(node, bots)) {
      botIds.add(botId)
    }
  }
  return [...botIds]
}
