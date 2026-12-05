// Pure layout and highlight derivations for the Company Pyramid Organization Chart.
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../../shared/ztc-bots/pelago-department-tree'
import {
  ancestorBotsOf,
  findChiefBot,
  normalizeBotOrg,
  type OrgTreeNode
} from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PyramidTaskBadge } from './PelagoOrgPyramidEmployeePill'

export const ACTIVE_DELEGATION_STATUSES = new Set([
  'assigned',
  'in_progress',
  'rejected',
  'stalled'
])

/** Match resolveEffectiveManager: prefer an active chief before falling back to a paused one. */
export function resolveDisplayChiefBot(bots: readonly Bot[]): Bot | null {
  return findChiefBot(bots, { activeOnly: true }) ?? findChiefBot(bots)
}

export function collectOrgSubtreeIds(nodes: readonly OrgTreeNode[], out: Set<string>): void {
  for (const node of nodes) {
    out.add(node.botId)
    collectOrgSubtreeIds(node.children, out)
  }
}

export function computePyramidTaskStats(
  delegations: readonly PelagoDelegationRecord[]
): Map<string, PyramidTaskBadge> {
  const map = new Map<string, PyramidTaskBadge>()
  for (const del of delegations) {
    if (!ACTIVE_DELEGATION_STATUSES.has(del.status)) {
      continue
    }
    const prev = map.get(del.assigneeBotId) ?? { active: 0, stalled: 0 }
    map.set(del.assigneeBotId, {
      active: prev.active + 1,
      stalled: prev.stalled + (del.status === 'stalled' ? 1 : 0)
    })
  }
  return map
}

export function computeDetachedOwnerBots(
  bots: readonly Bot[],
  departments: readonly PelagoDepartmentRecord[]
): Bot[] {
  const validDeptIds = new Set(departments.map((d) => d.deptId))
  const headIds = new Set(departments.map((d) => d.headBotId).filter(Boolean))
  return bots.filter((bot) => {
    const org = normalizeBotOrg(bot)
    const hasLiveDept = org.departmentId !== null && validDeptIds.has(org.departmentId)
    return org.role !== 'chief' && !hasLiveDept && !org.managerBotId && !headIds.has(bot.id)
  })
}

function pruneDepartmentNodes(
  nodes: readonly OrgTreeNode[],
  inDept: ReadonlySet<string>
): OrgTreeNode[] {
  const out: OrgTreeNode[] = []
  for (const node of nodes) {
    if (inDept.has(node.botId)) {
      continue
    }
    out.push({ ...node, children: pruneDepartmentNodes(node.children, inDept) })
  }
  return out
}

export function computeDirectUnderChiefTree(
  chiefBot: Bot | null,
  bots: readonly Bot[],
  departments: readonly PelagoDepartmentRecord[],
  tree: readonly OrgTreeNode[]
): OrgTreeNode[] {
  if (!chiefBot) {
    return []
  }
  const validDeptIds = new Set(departments.map((d) => d.deptId))
  const inDept = new Set<string>()
  for (const dept of departments) {
    if (dept.headBotId) {
      inDept.add(dept.headBotId)
    }
  }
  for (const bot of bots) {
    if (bot.org?.departmentId && validDeptIds.has(bot.org.departmentId)) {
      inDept.add(bot.id)
    }
  }
  const chiefChildren = tree.find((node) => node.botId === chiefBot.id)?.children ?? []
  return pruneDepartmentNodes(chiefChildren, inDept)
}

export function computeReportingHighlight(
  focusBotId: string | null,
  botById: ReadonlyMap<string, Bot>,
  bots: readonly Bot[],
  departments: readonly PelagoDepartmentRecord[]
): { highlightedBotIds: Set<string>; highlightedDeptIds: Set<string> } {
  const highlightedBotIds = new Set<string>()
  const highlightedDeptIds = new Set<string>()
  if (!focusBotId) {
    return { highlightedBotIds, highlightedDeptIds }
  }
  highlightedBotIds.add(focusBotId)
  for (const anc of ancestorBotsOf(bots, focusBotId, departments)) {
    highlightedBotIds.add(anc.id)
  }
  const validDeptIds = new Set(departments.map((d) => d.deptId))
  const rawDeptId = botById.get(focusBotId)?.org?.departmentId ?? null
  const deptId =
    (rawDeptId && validDeptIds.has(rawDeptId) ? rawDeptId : null) ??
    departments.find((d) => d.headBotId === focusBotId)?.deptId ??
    null
  if (deptId) {
    highlightedDeptIds.add(deptId)
    for (const anc of ancestorDepartmentsOf(departments, deptId)) {
      highlightedDeptIds.add(anc.deptId)
    }
  }
  return { highlightedBotIds, highlightedDeptIds }
}
