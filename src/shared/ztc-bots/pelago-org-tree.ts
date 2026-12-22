// Pure Org-Tree graph invariants, hierarchy relations, dynamic target resolution, and tree builder.
import type { PelagoDepartmentRecord } from './pelago-department-schema'
import {
  projectBotsWithEffectiveManagers,
  resolveActiveOrgOperatorBot,
  resolveDepartmentHeadBot,
  resolveDepartmentTargetBot,
  resolveEffectiveManager,
  type ActiveOrgOperatorResolution
} from './pelago-department-manager-resolution'
export { resolveActiveOrgOperatorBot, type ActiveOrgOperatorResolution }
import type { PelagoBotAuthority, PelagoBotOrg, PelagoOrgRole } from './pelago-org-schema'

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
  level: string | null
  department: string | null
  departmentId: string | null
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
  effectiveManagerBotId?: string | null
  depth: number
  children: OrgTreeNode[]
}

export type OrgValidationResult = { ok: true; depth: number } | { ok: false; message: string }

type Depts = readonly PelagoDepartmentRecord[]

const indexBots = <T extends OrgBotLike>(bots: readonly T[]) => new Map(bots.map((b) => [b.id, b]))

export function normalizeBotOrg(bot: Pick<OrgBotLike, 'org'> | null | undefined): NormalizedBotOrg {
  const raw = bot?.org
  return {
    role: raw?.role ?? 'member',
    title: raw?.title?.trim() || null,
    level: raw?.level?.trim() || null,
    department: raw?.department?.trim() || null,
    departmentId: raw?.departmentId?.trim() || null,
    managerBotId: raw?.managerBotId?.trim() || null,
    authority: raw?.authority ? { ...raw.authority } : {}
  }
}

export function hasAnyOrgHierarchy(bots: readonly OrgBotLike[], departments?: Depts): boolean {
  if (departments && departments.length > 0) {
    return true
  }
  return bots.some((bot) => {
    const org = normalizeBotOrg(bot)
    return (
      org.role !== 'member' ||
      org.managerBotId !== null ||
      org.departmentId !== null ||
      Boolean(org.title || org.level || org.department)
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

/** Walks upward from `botId`'s effective manager to the root, guarding against corrupt cycles. */
export function ancestorBotsOf<T extends OrgBotLike>(
  bots: readonly T[],
  botId: string,
  departments?: Depts
): T[] {
  const effById = indexBots(projectBotsWithEffectiveManagers(bots, departments))
  const rawById = indexBots(bots)
  const start = effById.get(botId)
  if (!start) {
    return []
  }
  const chain: T[] = []
  const seen = new Set<string>([botId])
  let cursorId = normalizeBotOrg(start).managerBotId
  while (cursorId && !seen.has(cursorId)) {
    seen.add(cursorId)
    const mgrEff = effById.get(cursorId)
    const mgrRaw = rawById.get(cursorId)
    if (!mgrEff || !mgrRaw) {
      break
    }
    chain.push(mgrRaw)
    cursorId = normalizeBotOrg(mgrEff).managerBotId
  }
  return chain
}

export function isOrgAncestor(
  bots: readonly OrgBotLike[],
  ancestorId: string,
  targetId: string,
  departments?: Depts
): boolean {
  return (
    Boolean(ancestorId && targetId && ancestorId !== targetId) &&
    ancestorBotsOf(bots, targetId, departments).some((manager) => manager.id === ancestorId)
  )
}

/** 1-based depth in the bot tree (top-level bot reporting to Owner = 1). */
export const orgDepthOf = (bots: readonly OrgBotLike[], botId: string, departments?: Depts) =>
  ancestorBotsOf(bots, botId, departments).length + 1

export function orgRelationBetween(
  bots: readonly OrgBotLike[],
  callerId: string,
  targetId: string,
  departments?: Depts
): OrgRelation {
  if (callerId === targetId) {
    return 'self'
  }
  if (isOrgAncestor(bots, callerId, targetId, departments)) {
    return 'superior'
  }
  if (isOrgAncestor(bots, targetId, callerId, departments)) {
    return 'subordinate'
  }
  const effById = indexBots(projectBotsWithEffectiveManagers(bots, departments))
  return normalizeBotOrg(effById.get(callerId)).managerBotId ===
    normalizeBotOrg(effById.get(targetId)).managerBotId
    ? 'peer'
    : 'cross_branch'
}

export function listDirectReports<T extends OrgBotLike>(
  bots: readonly T[],
  managerId: string,
  departments?: Depts
): T[] {
  if (!departments || departments.length === 0) {
    return bots.filter((bot) => normalizeBotOrg(bot).managerBotId === managerId)
  }
  const effById = indexBots(projectBotsWithEffectiveManagers(bots, departments))
  return bots.filter((bot) => normalizeBotOrg(effById.get(bot.id)).managerBotId === managerId)
}

export function listSubtreeBotIds(
  bots: readonly OrgBotLike[],
  managerId: string,
  departments?: Depts
): string[] {
  const effective = projectBotsWithEffectiveManagers(bots, departments)
  const result: string[] = []
  const queue = listDirectReports(effective, managerId).map((bot) => bot.id)
  const seen = new Set<string>([managerId])
  while (queue.length > 0) {
    const current = queue.shift()!
    if (seen.has(current)) {
      continue
    }
    seen.add(current)
    result.push(current)
    for (const child of listDirectReports(effective, current)) {
      if (!seen.has(child.id)) {
        queue.push(child.id)
      }
    }
  }
  return result
}

/** Finds the first active escalation target above `botId`, falling back to Chief if distinct. */
export function resolveEscalationTargetBot<T extends OrgBotLike>(
  bots: readonly T[],
  botId: string,
  departments?: Depts
): T | null {
  const activeAncestor = ancestorBotsOf(bots, botId, departments).find((manager) => !manager.paused)
  if (activeAncestor) {
    return activeAncestor
  }
  const chief = findChiefBot(bots, { activeOnly: true })
  return chief && chief.id !== botId ? chief : null
}

/** Resolves `$manager`, `$chief`, `$dept_head`, `dept:<name|id>`, exact bot id, or bot name. */
export function resolveDynamicOrgBotTarget<T extends OrgBotLike>(
  bots: readonly T[],
  selector: string,
  actorBotId?: string | null,
  departments?: Depts
): T | null {
  const trimmed = selector.trim()
  const lower = trimmed.toLowerCase()
  if (lower === '$chief') {
    return findChiefBot(bots, { activeOnly: true }) ?? findChiefBot(bots)
  }
  if (lower === '$manager') {
    return actorBotId ? resolveEscalationTargetBot(bots, actorBotId, departments) : null
  }
  if (lower === '$dept_head') {
    return departments
      ? resolveDepartmentHeadBot(bots, departments, actorBotId)
      : actorBotId
        ? resolveEscalationTargetBot(bots, actorBotId)
        : null
  }
  if (lower.startsWith('dept:') && departments && departments.length > 0) {
    return resolveDepartmentTargetBot(bots, departments, trimmed.slice(5))
  }
  return (
    bots.find((bot) => bot.id === trimmed) ??
    bots.find((bot) => bot.name.trim().toLowerCase() === lower) ??
    null
  )
}

/** Builds a clean hierarchical forest sorted by role priority then name. */
export function buildOrgTreeNodes(bots: readonly OrgBotLike[], departments?: Depts): OrgTreeNode[] {
  const effective = projectBotsWithEffectiveManagers(bots, departments)
  const rawById = indexBots(bots)
  const effById = indexBots(effective)
  const weight: Record<PelagoOrgRole, number> = { chief: 0, lead: 1, member: 2 }
  const sortBots = (list: readonly OrgBotLike[]) =>
    [...list].sort(
      (a, b) =>
        weight[normalizeBotOrg(a).role] - weight[normalizeBotOrg(b).role] ||
        a.name.localeCompare(b.name)
    )
  const visited = new Set<string>()
  const buildNode = (effBot: OrgBotLike, depth: number): OrgTreeNode => {
    visited.add(effBot.id)
    const raw = rawById.get(effBot.id) ?? effBot
    const children = sortBots(
      effective.filter((c) => !visited.has(c.id) && normalizeBotOrg(c).managerBotId === effBot.id)
    ).map((child) => buildNode(child, depth + 1))
    const resolvedMgr =
      departments && departments.length > 0
        ? resolveEffectiveManager(raw, bots, departments).managerBotId
        : normalizeBotOrg(raw).managerBotId
    return {
      botId: raw.id,
      name: raw.name,
      agent: raw.agent,
      paused: Boolean(raw.paused),
      org: normalizeBotOrg(raw),
      effectiveManagerBotId: resolvedMgr,
      depth,
      children
    }
  }
  const tree = sortBots(
    effective.filter((b) => {
      const m = normalizeBotOrg(b).managerBotId
      return !m || !effById.has(m) || m === b.id
    })
  ).map((root) => buildNode(root, 1))
  for (const bot of sortBots(effective)) {
    if (!visited.has(bot.id)) {
      tree.push(buildNode(bot, 1))
    }
  }
  return tree
}
