// Effective single solid-line manager derivation & dynamic department routing (`$dept_head`, `dept:<name>`).
import type { PelagoDepartmentRecord } from './pelago-department-schema'
import { PELAGO_MAX_ORG_DEPTH } from './pelago-org-schema'
import {
  ancestorDepartmentsOf,
  resolveDepartmentBySelector,
  type DeptOrgBotLike
} from './pelago-department-tree'

export type EffectiveManagerSource =
  | 'owner'
  | 'explicit'
  | 'department_head'
  | 'parent_department_head'
  | 'chief_fallback'

export type EffectiveManagerResolution = {
  managerBotId: string | null
  source: EffectiveManagerSource
}

function activeChief<T extends DeptOrgBotLike>(bots: readonly T[]): T | null {
  return bots.find((bot) => (bot.org?.role ?? 'member') === 'chief' && !bot.paused) ?? null
}

function activeOrFirstChief<T extends DeptOrgBotLike>(bots: readonly T[]): T | null {
  return activeChief(bots) ?? bots.find((bot) => (bot.org?.role ?? 'member') === 'chief') ?? null
}

export type ActiveOrgOperatorResolution<T extends DeptOrgBotLike> = {
  bot: T | null
  roleKind: 'chief' | 'department_head' | 'active_member' | 'company_charter' | 'all_paused'
  pausedChief: T | null
}

/** Resolves highest-authority active operator: active Chief -> active Dept Head/Lead -> active Member -> Charter. */
export function resolveActiveOrgOperatorBot<T extends DeptOrgBotLike>(
  bots: readonly T[],
  departments?: readonly PelagoDepartmentRecord[]
): ActiveOrgOperatorResolution<T> {
  const liveChief = activeChief(bots)
  if (liveChief) {
    return { bot: liveChief, roleKind: 'chief', pausedChief: null }
  }
  const pausedChief = bots.find((bot) => (bot.org?.role ?? 'member') === 'chief' && Boolean(bot.paused)) ?? null
  const activeById = new Map(bots.filter((b) => !b.paused).map((b) => [b.id, b]))
  if (departments && departments.length > 0) {
    for (const dept of departments) {
      const head = dept.headBotId ? activeById.get(dept.headBotId) : undefined
      if (head) {
        return { bot: head, roleKind: 'department_head', pausedChief }
      }
    }
  }
  const activeLead = bots.find((b) => !b.paused && (b.org?.role ?? 'member') === 'lead')
  if (activeLead) {
    return { bot: activeLead, roleKind: 'department_head', pausedChief }
  }
  const activeMember = bots.find((b) => !b.paused)
  if (activeMember) {
    return { bot: activeMember, roleKind: 'active_member', pausedChief }
  }
  return {
    bot: null,
    roleKind: bots.length === 0 ? 'company_charter' : 'all_paused',
    pausedChief
  }
}

/**
 * Resolves the single solid-line reporting manager for `bot`:
 * 1. `chief` always reports to Owner (`null`).
 * 2. Explicit `bot.org.managerBotId` overrides automatic department line (dotted/direct exception).
 * 3. Member of department `D` -> `D.headBotId` -> nearest ancestor department head -> `chief` -> Owner.
 * 4. Head of department `D` -> nearest ancestor department head -> `chief` -> Owner.
 */
export function resolveEffectiveManager(
  bot: DeptOrgBotLike,
  bots: readonly DeptOrgBotLike[],
  departments: readonly PelagoDepartmentRecord[]
): EffectiveManagerResolution {
  if ((bot.org?.role ?? 'member') === 'chief') {
    return { managerBotId: null, source: 'owner' }
  }
  const byBotId = new Set(bots.map((entry) => entry.id))
  const explicit = bot.org?.managerBotId?.trim() || null
  if (explicit && explicit !== bot.id && byBotId.has(explicit)) {
    return { managerBotId: explicit, source: 'explicit' }
  }
  const deptById = new Map(departments.map((entry) => [entry.deptId, entry]))
  const deptId = bot.org?.departmentId?.trim() || null
  const primaryDept =
    (deptId ? deptById.get(deptId) : undefined) ??
    departments.find((entry) => entry.headBotId === bot.id)
  if (!primaryDept) {
    return { managerBotId: null, source: 'owner' }
  }
  if (
    primaryDept.headBotId &&
    primaryDept.headBotId !== bot.id &&
    byBotId.has(primaryDept.headBotId)
  ) {
    return { managerBotId: primaryDept.headBotId, source: 'department_head' }
  }
  for (const anc of ancestorDepartmentsOf(departments, primaryDept.deptId)) {
    if (anc.headBotId && anc.headBotId !== bot.id && byBotId.has(anc.headBotId)) {
      return { managerBotId: anc.headBotId, source: 'parent_department_head' }
    }
  }
  const chief = activeOrFirstChief(bots)
  return chief && chief.id !== bot.id
    ? { managerBotId: chief.id, source: 'chief_fallback' }
    : { managerBotId: null, source: 'owner' }
}

/** Projects bots with cycle-safe effective `managerBotId` values so org-tree invariants apply uniformly. */
export function projectBotsWithEffectiveManagers<T extends DeptOrgBotLike>(
  bots: readonly T[],
  departments: readonly PelagoDepartmentRecord[] | undefined
): T[] {
  if (!departments || departments.length === 0) {
    return [...bots]
  }
  const rawManager = new Map<string, string | null>(
    bots.map((bot) => [bot.id, resolveEffectiveManager(bot, bots, departments).managerBotId])
  )
  const safeManager = new Map<string, string | null>()
  for (const bot of bots) {
    const candidate = rawManager.get(bot.id) ?? null
    if (!candidate) {
      safeManager.set(bot.id, null)
      continue
    }
    const seen = new Set<string>([bot.id])
    let cursor: string | null = candidate
    let steps = 0
    let cyclic = false
    while (cursor && steps <= PELAGO_MAX_ORG_DEPTH + bots.length) {
      if (seen.has(cursor)) {
        cyclic = true
        break
      }
      seen.add(cursor)
      cursor = rawManager.get(cursor) ?? null
      steps += 1
    }
    safeManager.set(bot.id, cyclic ? null : candidate)
  }
  return bots.map((bot) => {
    const nextManager = safeManager.get(bot.id) ?? null
    return (bot.org?.managerBotId ?? null) === nextManager
      ? bot
      : { ...bot, org: { ...bot.org, managerBotId: nextManager } }
  })
}

/** Resolves `$dept_head` relative to `actorBotId` (skips paused head toward nearest active ancestor head). */
export function resolveDepartmentHeadBot<T extends DeptOrgBotLike>(
  bots: readonly T[],
  departments: readonly PelagoDepartmentRecord[],
  actorBotId?: string | null
): T | null {
  if (!actorBotId || departments.length === 0) {
    return null
  }
  const byBotId = new Map(bots.map((entry) => [entry.id, entry]))
  const actor = byBotId.get(actorBotId)
  if (!actor) {
    return null
  }
  const deptById = new Map(departments.map((entry) => [entry.deptId, entry]))
  const dept =
    (actor.org?.departmentId ? deptById.get(actor.org.departmentId) : undefined) ??
    departments.find((entry) => entry.headBotId === actor.id)
  if (!dept) {
    return null
  }
  for (const entry of [dept, ...ancestorDepartmentsOf(departments, dept.deptId)]) {
    if (!entry.headBotId || entry.headBotId === actor.id) {
      continue
    }
    const head = byBotId.get(entry.headBotId)
    if (head && !head.paused) {
      return head
    }
  }
  const chief = activeChief(bots)
  return chief && chief.id !== actor.id ? chief : null
}

/** Resolves `dept:<name|id>` routing selector to that department's active head (or ancestor head / active chief / active member). */
export function resolveDepartmentTargetBot<T extends DeptOrgBotLike>(
  bots: readonly T[],
  departments: readonly PelagoDepartmentRecord[],
  deptSelector: string
): T | null {
  const dept = resolveDepartmentBySelector(departments, deptSelector)
  if (!dept) {
    return null
  }
  const byBotId = new Map(bots.map((entry) => [entry.id, entry]))
  for (const entry of [dept, ...ancestorDepartmentsOf(departments, dept.deptId)]) {
    if (!entry.headBotId) {
      continue
    }
    const head = byBotId.get(entry.headBotId)
    if (head && !head.paused) {
      return head
    }
  }
  const chief = activeChief(bots)
  if (chief) {
    return chief
  }
  return (
    bots.find((bot) => !bot.paused && bot.org?.departmentId === dept.deptId) ??
    bots.find((bot) => bot.org?.departmentId === dept.deptId) ??
    null
  )
}
