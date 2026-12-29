// Pure tree-ordered department grouping & role subtitle helpers for PelagoCompanySidebar.
import { deduplicatedBotMeta } from '@/components/pelago-org/pelago-org-display'
import { getAgentLabel } from '@/lib/agent-catalog/agent-catalog'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  buildDepartmentTreeNodes,
  type DepartmentTreeNode
} from '../../../shared/ztc-bots/pelago-department-tree'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'

export type PelagoRosterGroup = {
  id: string
  label: string | null
  depth?: number
  bots: Bot[]
}

const ROLE_ORDER: Record<string, number> = { chief: 0, lead: 1, member: 2 }

function sortBotsInGroup(bots: readonly Bot[]): Bot[] {
  return [...bots].toSorted((a, b) => {
    const ra = ROLE_ORDER[normalizeBotOrg(a).role] ?? 2
    const rb = ROLE_ORDER[normalizeBotOrg(b).role] ?? 2
    return ra !== rb ? ra - rb : a.name.localeCompare(b.name)
  })
}

function flattenDepartmentTreeOrder(
  nodes: readonly DepartmentTreeNode[],
  out: { deptId: string; label: string; depth: number }[] = []
): { deptId: string; label: string; depth: number }[] {
  for (const node of nodes) {
    const trimmed = node.department.name.trim()
    if (trimmed) {
      out.push({
        deptId: node.department.deptId,
        label: trimmed,
        depth: Math.max(0, node.depth - 1)
      })
    }
    if (node.children.length > 0) {
      flattenDepartmentTreeOrder(node.children, out)
    }
  }
  return out
}

export function groupPelagoRosterBots(
  bots: readonly Bot[],
  labels: { leadership: string; unassigned: string },
  deptNameById?: ReadonlyMap<string, string>,
  departments?: readonly PelagoDepartmentRecord[]
): PelagoRosterGroup[] {
  const hasDepts = Boolean(departments && departments.length > 0)
  if (bots.length === 0 && !hasDepts && (!deptNameById || deptNameById.size === 0)) {
    return []
  }
  const chiefs: Bot[] = []
  const byDept = new Map<string, { label: string; depth: number; bots: Bot[] }>()
  const unassigned: Bot[] = []
  const orderedDeptKeys: string[] = []
  const resolvedDeptNames = new Map<string, string>(deptNameById ?? [])
  const headDeptByBotId = new Map<string, string>()

  if (departments && departments.length > 0) {
    const tree = buildDepartmentTreeNodes(departments, bots)
    for (const item of flattenDepartmentTreeOrder(tree.roots)) {
      const key = `id:${item.deptId}`
      resolvedDeptNames.set(item.deptId, item.label)
      byDept.set(key, { label: item.label, depth: item.depth, bots: [] })
      orderedDeptKeys.push(key)
    }
    for (const dept of departments) {
      if (dept.headBotId && !headDeptByBotId.has(dept.headBotId)) {
        headDeptByBotId.set(dept.headBotId, dept.deptId)
      }
    }
  }
  if (deptNameById) {
    for (const [deptId, rawName] of deptNameById.entries()) {
      const trimmed = rawName.trim()
      const key = `id:${deptId}`
      if (trimmed && !byDept.has(key)) {
        byDept.set(key, { label: trimmed, depth: 0, bots: [] })
      }
    }
  }

  for (const bot of bots) {
    const org = normalizeBotOrg(bot)
    if (org.role === 'chief') {
      chiefs.push(bot)
      continue
    }
    const effectiveDeptId =
      (org.departmentId && resolvedDeptNames.has(org.departmentId) ? org.departmentId : null) ??
      headDeptByBotId.get(bot.id) ??
      org.departmentId
    const mappedDept = effectiveDeptId ? resolvedDeptNames.get(effectiveDeptId) : undefined
    const deptLabel = (mappedDept ?? org.department ?? '').trim()
    if (deptLabel) {
      const key = effectiveDeptId ? `id:${effectiveDeptId}` : `name:${deptLabel.toLowerCase()}`
      const bucket = byDept.get(key)
      if (bucket) {
        bucket.bots.push(bot)
      } else {
        byDept.set(key, { label: deptLabel, depth: 0, bots: [bot] })
      }
    } else {
      unassigned.push(bot)
    }
  }

  const groups: PelagoRosterGroup[] = []
  if (chiefs.length > 0) {
    groups.push({ id: 'leadership', label: labels.leadership, bots: sortBotsInGroup(chiefs) })
  }
  const emittedKeys = new Set<string>()
  for (const key of orderedDeptKeys) {
    const entry = byDept.get(key)
    if (entry) {
      emittedKeys.add(key)
      groups.push({
        id: `dept:${key}`,
        label: entry.label,
        depth: entry.depth,
        bots: sortBotsInGroup(entry.bots)
      })
    }
  }
  const remainingDepts = [...byDept.entries()]
    .filter(([key]) => !emittedKeys.has(key))
    .toSorted((a, b) => a[1].label.localeCompare(b[1].label))
  for (const [key, entry] of remainingDepts) {
    groups.push({
      id: `dept:${key}`,
      label: entry.label,
      depth: entry.depth,
      bots: sortBotsInGroup(entry.bots)
    })
  }
  if (unassigned.length > 0) {
    groups.push({
      id: 'unassigned',
      label: groups.length > 0 ? labels.unassigned : null,
      bots: sortBotsInGroup(unassigned)
    })
  }
  return groups
}

/** The employee's job, and the program they run on when it is not Pelago itself; empty when the name says it. */
export function buildPelagoSidebarRoleSubtitle(
  bot: Bot,
  terms: ResolvedPelagoOrgTerminology
): string {
  const org = normalizeBotOrg(bot)
  const meta = deduplicatedBotMeta(bot, terms)
  // Pelago's own engine is what everybody runs on unless another program is named.
  const engine = bot.agent === 'pelago-direct' ? '' : getAgentLabel(bot.agent)
  const roleText =
    (org.role === 'chief'
      ? meta.roleBadge || meta.titleLabel
      : meta.titleLabel || meta.roleBadge || (org.role === 'member' ? terms.memberLabel : '')) || ''
  const shownRole = roleText.trim().toLowerCase() === bot.name.trim().toLowerCase() ? '' : roleText
  return [shownRole, engine].filter(Boolean).join(' \u00b7 ')
}
