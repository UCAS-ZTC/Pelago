// Downward delegation target resolution, including headless department handling (`dept:<name|id>`).
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  listSubtreeDepartmentIds,
  resolveDepartmentBySelector
} from '../../../shared/ztc-bots/pelago-department-tree'
import { isOrgAncestor, resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'

/**
 * Resolves the target subordinate for a downward delegation dispatch.
 * Unlike upward/event routing, `dept:<name|id>` never falls back upward to the Chief or issuer:
 * - Active department head -> routes to the head.
 * - Headless department with 1 active subordinate member -> routes to that sole member.
 * - Headless department with 2+ active subordinate members -> throws an actionable error listing members.
 * - Headless department with 0 active subordinate members -> throws a clear availability error.
 */
export function resolveDelegationDispatchTarget(
  bots: readonly Bot[],
  toBot: string,
  issuerBot: Bot | null,
  departments?: readonly PelagoDepartmentRecord[]
): Bot {
  const trimmed = toBot.trim()
  if (trimmed.toLowerCase().startsWith('dept:')) {
    const selector = trimmed.slice(5).trim()
    const dept =
      departments && departments.length > 0
        ? resolveDepartmentBySelector(departments, selector)
        : null
    if (!dept) {
      throw new Error(`Target department not found: ${toBot}`)
    }
    const head = dept.headBotId ? (bots.find((b) => b.id === dept.headBotId) ?? null) : null
    if (
      head &&
      !head.paused &&
      head.id !== issuerBot?.id &&
      (!issuerBot || isOrgAncestor(bots, issuerBot.id, head.id, departments))
    ) {
      return head
    }
    const isEligibleSubordinate = (bot: Bot): boolean =>
      !bot.paused &&
      bot.id !== issuerBot?.id &&
      (!issuerBot || isOrgAncestor(bots, issuerBot.id, bot.id, departments))
    const directMembers = bots.filter(
      (bot) => bot.org?.departmentId === dept.deptId && isEligibleSubordinate(bot)
    )
    let candidates = directMembers
    if (candidates.length === 0 && departments) {
      const subtreeIds = new Set(listSubtreeDepartmentIds(departments, dept.deptId))
      subtreeIds.delete(dept.deptId)
      candidates = bots.filter(
        (bot) =>
          Boolean(bot.org?.departmentId && subtreeIds.has(bot.org.departmentId)) &&
          isEligibleSubordinate(bot)
      )
    }
    if (candidates.length === 1) {
      return candidates[0]!
    }
    if (candidates.length > 1) {
      const names = candidates.map((m) => m.name).join(', ')
      throw new Error(
        `Department "${dept.name}" has no active head assigned (${candidates.length} active members: ${names}). Assign a department head first, or dispatch directly to a specific member (--to "<member-name>").`
      )
    }
    if (head?.paused) {
      throw new Error(
        `Department "${dept.name}" head "${head.name}" is paused and no active subordinate members are available for dispatch.`
      )
    }
    throw new Error(
      `Department "${dept.name}" has no active head or active subordinate members available for dispatch.`
    )
  }

  const target = resolveDynamicOrgBotTarget(bots, toBot, issuerBot?.id ?? null, departments)
  if (!target) {
    throw new Error(`Target bot not found: ${toBot}`)
  }
  return target
}
