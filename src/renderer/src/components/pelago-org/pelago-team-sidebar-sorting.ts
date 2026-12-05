// Reactive Needs-You subscription and pure filter, sort, urgent-subordinate & tree-flatten helpers for PelagoTeamOrgSidebar.
import { useMemo, useSyncExternalStore } from 'react'
import { readBotItemsNeedingOwner, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg, type OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PyramidTaskBadge } from './PelagoOrgPyramidEmployeePill'

const ROLE_ORDER: Record<string, number> = { chief: 0, lead: 1, member: 2 }
const OWNER_ACTION_DELEGATION_STATUSES = new Set(['failed', 'escalated', 'submitted'])

/** Subscribes to publishBotNeedsYou notices (which do not reflatten useBots()) via a stable string snapshot. */
export function useHostBotNeedsYouMap(bots: readonly Bot[]): ReadonlyMap<string, number> {
  const signature = useSyncExternalStore(
    subscribeToBotChanges,
    () => bots.map((bot) => `${bot.id}:${readBotItemsNeedingOwner(bot) ?? 0}`).join(','),
    () => ''
  )
  return useMemo(() => {
    const map = new Map<string, number>()
    if (!signature) {
      return map
    }
    for (const bot of bots) {
      const count = readBotItemsNeedingOwner(bot) ?? 0
      if (count > 0) {
        map.set(bot.id, count)
      }
    }
    return map
  }, [bots, signature])
}

export function buildDepartmentLookupMaps(departments: readonly PelagoDepartmentRecord[]): {
  deptNameById: Map<string, string>
  ledDeptNameByBotId: Map<string, string>
  linkedDeptByGroupId: Map<string, PelagoDepartmentRecord>
} {
  const deptNameById = new Map<string, string>()
  const ledDeptNameByBotId = new Map<string, string>()
  const linkedDeptByGroupId = new Map<string, PelagoDepartmentRecord>()
  for (const d of departments) {
    deptNameById.set(d.deptId, d.name)
    if (d.headBotId && !ledDeptNameByBotId.has(d.headBotId)) {
      ledDeptNameByBotId.set(d.headBotId, d.name)
    }
    if (d.linkedGroupId) {
      linkedDeptByGroupId.set(d.linkedGroupId, d)
    }
  }
  return { deptNameById, ledDeptNameByBotId, linkedDeptByGroupId }
}

export function flattenSidebarOrgTree(
  nodes: readonly OrgTreeNode[],
  botById: ReadonlyMap<string, Bot>,
  out: { bot: Bot; depth: number }[] = []
): { bot: Bot; depth: number }[] {
  for (const node of nodes) {
    const bot = botById.get(node.botId)
    if (bot) {
      out.push({ bot, depth: Math.max(0, node.depth - 1) })
    }
    if (node.children.length > 0) {
      flattenSidebarOrgTree(node.children, botById, out)
    }
  }
  return out
}

export function botMatchesTeamSidebarQuery(
  bot: Bot,
  normalizedQuery: string,
  deptNameById: ReadonlyMap<string, string>,
  departments: readonly PelagoDepartmentRecord[]
): boolean {
  if (!normalizedQuery) {
    return true
  }
  const deptName = bot.org?.departmentId ? (deptNameById.get(bot.org.departmentId) ?? '') : ''
  const ledDeptMatch = departments.some(
    (d) => d.headBotId === bot.id && d.name.toLowerCase().includes(normalizedQuery)
  )
  return (
    bot.name.toLowerCase().includes(normalizedQuery) ||
    (bot.org?.title ?? '').toLowerCase().includes(normalizedQuery) ||
    (bot.org?.level ?? '').toLowerCase().includes(normalizedQuery) ||
    (bot.org?.department ?? '').toLowerCase().includes(normalizedQuery) ||
    deptName.toLowerCase().includes(normalizedQuery) ||
    ledDeptMatch
  )
}

export function resolveSidebarBotDeptLabel(
  bot: Bot,
  deptNameById: ReadonlyMap<string, string> | undefined,
  ledDeptNameByBotId?: ReadonlyMap<string, string>
): string | undefined {
  if (deptNameById && bot.org?.departmentId) {
    const mapped = deptNameById.get(bot.org.departmentId)
    if (mapped) {
      return mapped
    }
  }
  const led = ledDeptNameByBotId?.get(bot.id)
  if (led) {
    return led
  }
  // Return undefined (not null) so deduplicatedBotMeta preserves legacy bot.org.department text.
  return undefined
}

export function sortTeamSidebarBots(
  bots: readonly Bot[],
  needsYouByBotId: ReadonlyMap<string, number>,
  unreadByBotKey: ReadonlyMap<string, boolean>,
  taskStatsByBotId: ReadonlyMap<string, PyramidTaskBadge>
): Bot[] {
  return [...bots].sort((a, b) => {
    const na = needsYouByBotId.get(a.id) ?? 0
    const nb = needsYouByBotId.get(b.id) ?? 0
    if (na !== nb) {
      return nb - na
    }
    const sa = a.paused ? 0 : (taskStatsByBotId.get(a.id)?.stalled ?? 0)
    const sb = b.paused ? 0 : (taskStatsByBotId.get(b.id)?.stalled ?? 0)
    if (sa !== sb) {
      return sb - sa
    }
    const ua = unreadByBotKey.get(botRefKey(a)) ? 1 : 0
    const ub = unreadByBotKey.get(botRefKey(b)) ? 1 : 0
    if (ua !== ub) {
      return ub - ua
    }
    const ra = ROLE_ORDER[normalizeBotOrg(a).role] ?? 2
    const rb = ROLE_ORDER[normalizeBotOrg(b).role] ?? 2
    return ra - rb || a.name.localeCompare(b.name)
  })
}

/** Urgent subordinates surfaced in Executive-only mode so owner alerts, stalled tasks & owner-dispatched reviews are never missed. */
export function selectUrgentSubordinates(
  bots: readonly Bot[],
  chiefBotIds: ReadonlySet<string>,
  needsYouByBotId: ReadonlyMap<string, number>,
  taskStatsByBotId: ReadonlyMap<string, PyramidTaskBadge>,
  delegations: readonly PelagoDelegationRecord[],
  hostOffline: boolean
): Bot[] {
  const ownerPendingBotIds = new Set<string>()
  if (!hostOffline) {
    for (const del of delegations) {
      if (del.issuerBotId === null && OWNER_ACTION_DELEGATION_STATUSES.has(del.status)) {
        ownerPendingBotIds.add(del.assigneeBotId)
      }
    }
  }
  return bots.filter((bot) => {
    if (chiefBotIds.has(bot.id)) {
      return false
    }
    const needs = needsYouByBotId.get(bot.id) ?? 0
    if (needs > 0) {
      return true
    }
    if (hostOffline) {
      return false
    }
    const stalled = !bot.paused ? (taskStatsByBotId.get(bot.id)?.stalled ?? 0) : 0
    return stalled > 0 || ownerPendingBotIds.has(bot.id)
  })
}
