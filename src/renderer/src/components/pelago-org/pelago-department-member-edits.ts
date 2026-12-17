// Delta-based department member selection helpers so live externally-added bots are never overwritten on Save.
import type { Bot } from '../../../../shared/bot-types'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'

export type DepartmentMemberEditDelta = {
  deptId: string
  added: readonly string[]
  removed: readonly string[]
}

export const emptyDepartmentMemberEdits = (deptId: string): DepartmentMemberEditDelta => ({
  deptId,
  added: [],
  removed: []
})

export function liveDepartmentMemberIds(bots: readonly Bot[], deptId: string): string[] {
  return bots
    .filter((b) => normalizeBotOrg(b).departmentId === deptId && normalizeBotOrg(b).role !== 'chief')
    .map((b) => b.id)
}

export function resolveDepartmentMemberIds(
  liveIds: readonly string[],
  assignableBots: readonly Bot[],
  edits: DepartmentMemberEditDelta,
  deptId: string
): string[] {
  const active = edits.deptId === deptId ? edits : emptyDepartmentMemberEdits(deptId)
  const assignableSet = new Set(assignableBots.map((b) => b.id))
  const removedSet = new Set(active.removed)
  const liveSet = new Set(liveIds)
  return [
    ...liveIds.filter((id) => !removedSet.has(id)),
    ...active.added.filter((id) => assignableSet.has(id) && !liveSet.has(id))
  ]
}

export function toggleDepartmentMemberEdit(
  prev: DepartmentMemberEditDelta,
  deptId: string,
  botId: string,
  liveIds: readonly string[],
  currentSelectedIds: readonly string[]
): DepartmentMemberEditDelta {
  const base = prev.deptId === deptId ? prev : emptyDepartmentMemberEdits(deptId)
  const isLive = liveIds.includes(botId)
  const isSelected = currentSelectedIds.includes(botId)
  if (isSelected) {
    return {
      deptId,
      added: base.added.filter((id) => id !== botId),
      removed: isLive && !base.removed.includes(botId) ? [...base.removed, botId] : base.removed
    }
  }
  return {
    deptId,
    added: !isLive && !base.added.includes(botId) ? [...base.added, botId] : base.added,
    removed: base.removed.filter((id) => id !== botId)
  }
}
