// Pure Org-Tree graph invariants, hierarchy relations, dynamic target resolution, and tree builder.
import {
  PELAGO_MAX_ORG_DEPTH,
  type PelagoBotAuthority,
  type PelagoBotOrg,
  type PelagoOrgRole
} from './pelago-org-schema'

export type OrgBotLike = {
  id: string
  name: string
  agent?: string
  paused?: boolean
  org?: PelagoBotOrg
}

export type NormalizedBotOrg = {
  role: PelagoOrgRole
  title: string | null
  department: string | null
  managerBotId: string | null
  authority: PelagoBotAuthority
}

export type OrgRelation = 'self' | 'superior' | 'subordinate' | 'peer' | 'cross_branch'

export type OrgTreeNode = {
  botId: string
  name: string
  agent?: string
  paused: boolean
  org: NormalizedBotOrg
  depth: number
  children: OrgTreeNode[]
}

export type OrgValidationResult = { ok: true; depth: number } | { ok: false; message: string }

export function normalizeBotOrg(bot: Pick<OrgBotLike, 'org'> | null | undefined): NormalizedBotOrg {
  const raw = bot?.org
  return {
    role: raw?.role ?? 'member',
    title: raw?.title?.trim() || null,
    department: raw?.department?.trim() || null,
    managerBotId: raw?.managerBotId?.trim() || null,
    authority: raw?.authority ? { ...raw.authority } : {}
  }
}

export function hasAnyOrgHierarchy(bots: readonly OrgBotLike[]): boolean {
  return bots.some((bot) => {
    const org = normalizeBotOrg(bot)
    return (
      org.role !== 'member' || org.managerBotId !== null || Boolean(org.title || org.department)
    )
  })
}

export function findChiefBot<T extends OrgBotLike>(
  bots: readonly T[],
  options: { activeOnly?: boolean } = {}
): T | null {
  return (
    bots.find(
      (bot) => normalizeBotOrg(bot).role === 'chief' && (!options.activeOnly || !bot.paused)
    ) ?? null
  )
}

function indexBots<T extends OrgBotLike>(bots: readonly T[]): Map<string, T> {
  return new Map(bots.map((bot) => [bot.id, bot]))
}

/** Walks upward from `botId`'s direct manager to the root, guarding against corrupt cycles. */
export function ancestorBotsOf<T extends OrgBotLike>(bots: readonly T[], botId: string): T[] {
  const byId = indexBots(bots)
  const start = byId.get(botId)
  if (!start) {
    return []
  }
  const chain: T[] = []
  const seen = new Set<string>([botId])
  let cursorId = normalizeBotOrg(start).managerBotId
  while (cursorId && !seen.has(cursorId)) {
    seen.add(cursorId)
    const manager = byId.get(cursorId)
    if (!manager) {
      break
    }
    chain.push(manager)
    cursorId = normalizeBotOrg(manager).managerBotId
  }
  return chain
}

export function isOrgAncestor(
  bots: readonly OrgBotLike[],
  ancestorId: string,
  targetId: string
): boolean {
  if (!ancestorId || !targetId || ancestorId === targetId) {
    return false
  }
  return ancestorBotsOf(bots, targetId).some((manager) => manager.id === ancestorId)
}

/** 1-based depth in the bot tree (top-level bot reporting to Owner = 1). */
export function orgDepthOf(bots: readonly OrgBotLike[], botId: string): number {
  return ancestorBotsOf(bots, botId).length + 1
}

export function orgRelationBetween(
  bots: readonly OrgBotLike[],
  callerId: string,
  targetId: string
): OrgRelation {
  if (callerId === targetId) {
    return 'self'
  }
  if (isOrgAncestor(bots, callerId, targetId)) {
    return 'superior'
  }
  if (isOrgAncestor(bots, targetId, callerId)) {
    return 'subordinate'
  }
  const byId = indexBots(bots)
  const callerMgr = normalizeBotOrg(byId.get(callerId)).managerBotId
  const targetMgr = normalizeBotOrg(byId.get(targetId)).managerBotId
  return callerMgr === targetMgr ? 'peer' : 'cross_branch'
}

export function listDirectReports<T extends OrgBotLike>(
  bots: readonly T[],
  managerId: string
): T[] {
  return bots.filter((bot) => normalizeBotOrg(bot).managerBotId === managerId)
}

export function listSubtreeBotIds(bots: readonly OrgBotLike[], managerId: string): string[] {
  const result: string[] = []
  const queue = listDirectReports(bots, managerId).map((bot) => bot.id)
  const seen = new Set<string>([managerId])
  while (queue.length > 0) {
    const current = queue.shift()!
    if (seen.has(current)) {
      continue
    }
    seen.add(current)
    result.push(current)
    for (const child of listDirectReports(bots, current)) {
      if (!seen.has(child.id)) {
        queue.push(child.id)
      }
    }
  }
  return result
}

/** Finds the first active (non-paused) escalation target above `botId`, falling back to Chief if distinct. */
export function resolveEscalationTargetBot<T extends OrgBotLike>(
  bots: readonly T[],
  botId: string
): T | null {
  const activeAncestor = ancestorBotsOf(bots, botId).find((manager) => !manager.paused)
  if (activeAncestor) {
    return activeAncestor
  }
  const chief = findChiefBot(bots, { activeOnly: true })
  return chief && chief.id !== botId ? chief : null
}

/** Resolves `$manager`, `$chief`, exact bot id, or case-insensitive bot name. */
export function resolveDynamicOrgBotTarget<T extends OrgBotLike>(
  bots: readonly T[],
  selector: string,
  actorBotId?: string | null
): T | null {
  const trimmed = selector.trim()
  const lower = trimmed.toLowerCase()
  if (lower === '$chief') {
    return findChiefBot(bots, { activeOnly: true }) ?? findChiefBot(bots)
  }
  if (lower === '$manager') {
    if (!actorBotId) {
      return null
    }
    return resolveEscalationTargetBot(bots, actorBotId)
  }
  return (
    bots.find((bot) => bot.id === trimmed) ??
    bots.find((bot) => bot.name.trim().toLowerCase() === lower) ??
    null
  )
}

/** Validates an `org` edit against self-parenting, cycles, missing manager, and max depth. */
export function validateBotOrgAssignment(
  bots: readonly OrgBotLike[],
  botId: string,
  nextOrg: PelagoBotOrg | null | undefined
): OrgValidationResult {
  const managerId = nextOrg?.managerBotId?.trim() || null
  if (!managerId) {
    return { ok: true, depth: 1 }
  }
  if (managerId === botId) {
    return { ok: false, message: 'A bot cannot report to itself.' }
  }
  if (!indexBots(bots).has(managerId)) {
    return { ok: false, message: `Manager bot not found: ${managerId}` }
  }
  if (listSubtreeBotIds(bots, botId).includes(managerId)) {
    return { ok: false, message: 'Reporting line would create a cycle in the organization tree.' }
  }
  const nextBottomDepth = orgDepthOf(bots, managerId) + 1 + computeMaxSubtreeHeight(bots, botId)
  if (nextBottomDepth > PELAGO_MAX_ORG_DEPTH) {
    return {
      ok: false,
      message: `Organization depth would reach ${nextBottomDepth}, exceeding maximum depth ${PELAGO_MAX_ORG_DEPTH}.`
    }
  }
  return { ok: true, depth: orgDepthOf(bots, managerId) + 1 }
}

function computeMaxSubtreeHeight(bots: readonly OrgBotLike[], rootId: string): number {
  const seen = new Set<string>([rootId])
  const walk = (id: string): number => {
    let best = 0
    for (const child of listDirectReports(bots, id)) {
      if (seen.has(child.id)) {
        continue
      }
      seen.add(child.id)
      best = Math.max(best, 1 + walk(child.id))
    }
    return best
  }
  return walk(rootId)
}

/** Plans orphan promotion patches when deleting a manager bot so no child keeps a dangling managerBotId. */
export function planOrphanPromotions(
  bots: readonly OrgBotLike[],
  deletedBotId: string
): { botId: string; nextManagerBotId: string | null }[] {
  const deleted = bots.find((bot) => bot.id === deletedBotId)
  const fallbackManager = deleted ? normalizeBotOrg(deleted).managerBotId : null
  const safeFallback = fallbackManager && fallbackManager !== deletedBotId ? fallbackManager : null
  return listDirectReports(bots, deletedBotId).map((child) => ({
    botId: child.id,
    nextManagerBotId: safeFallback
  }))
}

/** Builds a clean hierarchical forest (roots report directly to the Owner) sorted by role priority then name. */
export function buildOrgTreeNodes(bots: readonly OrgBotLike[]): OrgTreeNode[] {
  const byId = indexBots(bots)
  const roleWeight: Record<PelagoOrgRole, number> = { chief: 0, lead: 1, member: 2 }
  const sortBots = (list: readonly OrgBotLike[]): OrgBotLike[] =>
    [...list].sort((a, b) => {
      const rw = roleWeight[normalizeBotOrg(a).role] - roleWeight[normalizeBotOrg(b).role]
      return rw !== 0 ? rw : a.name.localeCompare(b.name)
    })

  const visited = new Set<string>()
  const buildNode = (bot: OrgBotLike, depth: number): OrgTreeNode => {
    visited.add(bot.id)
    const children = sortBots(
      bots.filter(
        (candidate) =>
          !visited.has(candidate.id) && normalizeBotOrg(candidate).managerBotId === bot.id
      )
    ).map((child) => buildNode(child, depth + 1))
    return {
      botId: bot.id,
      name: bot.name,
      agent: bot.agent,
      paused: Boolean(bot.paused),
      org: normalizeBotOrg(bot),
      depth,
      children
    }
  }

  const roots = sortBots(
    bots.filter((bot) => {
      const managerId = normalizeBotOrg(bot).managerBotId
      return !managerId || !byId.has(managerId) || managerId === bot.id
    })
  )
  const tree = roots.map((root) => buildNode(root, 1))
  for (const bot of sortBots(bots)) {
    if (!visited.has(bot.id)) {
      tree.push(buildNode(bot, 1))
    }
  }
  return tree
}
