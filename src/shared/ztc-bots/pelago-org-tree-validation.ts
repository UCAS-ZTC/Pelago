// Pure org assignment & full effective-graph validation (cycles + max depth) & orphan promotion.
import type { PelagoDepartmentRecord } from './pelago-department-schema'
import {
  projectBotsWithEffectiveManagers,
  resolveEffectiveManager
} from './pelago-department-manager-resolution'
import { PELAGO_MAX_ORG_DEPTH, type PelagoBotOrg } from './pelago-org-schema'
import {
  listDirectReports,
  listSubtreeBotIds,
  normalizeBotOrg,
  orgDepthOf,
  type OrgBotLike,
  type OrgValidationResult
} from './pelago-org-tree'

function computeMaxSubtreeHeight(bots: readonly OrgBotLike[], rootId: string): number {
  const seen = new Set<string>([rootId])
  const walk = (id: string): number => {
    let best = 0
    for (const child of listDirectReports(bots, id)) {
      if (!seen.has(child.id)) {
        seen.add(child.id)
        best = Math.max(best, 1 + walk(child.id))
      }
    }
    return best
  }
  return walk(rootId)
}

/** Validates an entire simulated bot + department org graph has zero cycles and max depth <= PELAGO_MAX_ORG_DEPTH. */
export function validateEffectiveOrgGraph(
  bots: readonly OrgBotLike[],
  departments: readonly PelagoDepartmentRecord[]
): OrgValidationResult {
  const rawManager = new Map<string, string | null>(
    bots.map((bot) => [bot.id, resolveEffectiveManager(bot, bots, departments).managerBotId])
  )
  let maxDepth = 1
  for (const bot of bots) {
    const seen = new Set<string>([bot.id])
    let cursor = rawManager.get(bot.id) ?? null
    let depth = 1
    while (cursor) {
      if (seen.has(cursor)) {
        return {
          ok: false,
          message: `Reporting line would create a cycle involving "${bot.name}".`
        }
      }
      seen.add(cursor)
      depth += 1
      if (depth > PELAGO_MAX_ORG_DEPTH) {
        return {
          ok: false,
          message: `Organization depth would reach ${depth}, exceeding maximum depth ${PELAGO_MAX_ORG_DEPTH}.`
        }
      }
      cursor = rawManager.get(cursor) ?? null
    }
    maxDepth = Math.max(maxDepth, depth)
  }
  return { ok: true, depth: maxDepth }
}

/** Validates an `org` edit against self-parenting, cycles (including derived dept heads), missing manager, and max depth. */
export function validateBotOrgAssignment(
  bots: readonly OrgBotLike[],
  botId: string,
  nextOrg: PelagoBotOrg | null | undefined,
  departments?: readonly PelagoDepartmentRecord[]
): OrgValidationResult {
  const managerId = nextOrg?.managerBotId?.trim() || null
  if (!managerId) {
    if (!departments || departments.length === 0) {
      return { ok: true, depth: 1 }
    }
    const nextBots = bots.map((e) => (e.id === botId ? { ...e, org: nextOrg ?? undefined } : e))
    const graphCheck = validateEffectiveOrgGraph(nextBots, departments)
    if (!graphCheck.ok) {
      return graphCheck
    }
    const depth = orgDepthOf(nextBots, botId, departments)
    return { ok: true, depth }
  }
  if (managerId === botId) {
    return { ok: false, message: 'A bot cannot report to itself.' }
  }
  if (!bots.some((entry) => entry.id === managerId)) {
    return { ok: false, message: `Manager bot not found: ${managerId}` }
  }
  if (listSubtreeBotIds(bots, botId, departments).includes(managerId)) {
    return { ok: false, message: 'Reporting line would create a cycle in the organization tree.' }
  }
  const effective = projectBotsWithEffectiveManagers(bots, departments)
  const depth = orgDepthOf(effective, managerId) + 1
  const bottom = depth + computeMaxSubtreeHeight(effective, botId)
  return bottom > PELAGO_MAX_ORG_DEPTH
    ? {
        ok: false,
        message: `Organization depth would reach ${bottom}, exceeding maximum depth ${PELAGO_MAX_ORG_DEPTH}.`
      }
    : { ok: true, depth }
}

/** Plans orphan promotion patches when deleting a manager bot so no child keeps a dangling managerBotId. */
export function planOrphanPromotions(
  bots: readonly OrgBotLike[],
  deletedBotId: string
): { botId: string; nextManagerBotId: string | null }[] {
  const deleted = bots.find((bot) => bot.id === deletedBotId)
  const fallback = deleted ? normalizeBotOrg(deleted).managerBotId : null
  const safeFallback = fallback && fallback !== deletedBotId ? fallback : null
  return listDirectReports(bots, deletedBotId).map((child) => ({
    botId: child.id,
    nextManagerBotId: safeFallback
  }))
}
