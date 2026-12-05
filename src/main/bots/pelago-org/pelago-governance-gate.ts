// Unified governance authorization gate for Pelago Bot self-configuration and hierarchical authority.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type {
  PelagoDelegationGrantScope,
  PelagoGovernancePolicy,
  PelagoOrgRole
} from '../../../shared/ztc-bots/pelago-org-schema'
import { isOrgAncestor, listSubtreeBotIds } from '../../../shared/ztc-bots/pelago-org-tree'
import type { ZtcEventRoute } from '../../../shared/ztc-events/ztc-event-types'

export type PelagoGovernanceRequest = {
  action: PelagoGovernanceAction
  /** Target bot ID for subordinate/org mutations, or rule/shared target identifier. */
  targetBotId?: string | null
  /** Target department ID for department metadata or memory mutations. */
  targetDepartmentId?: string | null
  /** Event routes inspected for shell `run_command` or cross-subtree targets. */
  eventRoutes?: readonly ZtcEventRoute[]
  /** True when the request tries to modify `governancePolicy` or elevate high-risk authority. */
  touchesPrivilegePolicy?: boolean
  /** True when `bot.org.assign` alters a bot's department assignment. */
  touchesDepartment?: boolean
  /** True when `bot.org.assign` changes the role of a bot currently holding `lead` or department head. */
  targetIsLeadOrDeptHead?: boolean
  /** Bot ID that would be auto-promoted to `lead` via `department.upsert` head appointment. */
  promotesHeadBotId?: string | null
  /** True when `department.upsert` / `department.assign` alters bot org memberships. */
  mutatesDepartmentMembers?: boolean
  /** Proposed role / manager on `bot.org.assign` so Team Leads stay strictly within their subtree. */
  proposedRole?: PelagoOrgRole
  proposedManagerBotId?: string | null
  /** True when an event action (e.g. `events.replay`) requires global `manageEventRules` authority. */
  requireGlobalEventRules?: boolean
}

export type PelagoGovernanceDecision =
  | {
      verdict: 'allow'
      actorKind: 'owner'
      actorBot: null
      authorizedByBotId: null
      delegationId: null
    }
  | {
      verdict: 'allow' | 'propose'
      actorKind: 'bot'
      actorBot: Bot
      authorizedByBotId: string | null
      delegationId: string | null
    }
  | { verdict: 'deny'; message: string }

export type PelagoGovernanceEvalInput = {
  isOwnerCaller: boolean
  callerBot: Bot | null
  turnActsForOwner: boolean
  bots: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  policy: PelagoGovernancePolicy
  activeDelegation: PelagoDelegationRecord | null
  request: PelagoGovernanceRequest
}

export function routesContainShellCommand(routes: readonly ZtcEventRoute[] | undefined): boolean {
  return Boolean(routes?.some((route) => route.action.kind === 'run_command'))
}

function routesStayWithinBotIds(
  routes: readonly ZtcEventRoute[] | undefined,
  allowedBotIds: ReadonlySet<string>,
  allBots: readonly Bot[]
): boolean {
  if (!routes || routes.length === 0) {
    return true
  }
  const byName = new Map(allBots.map((bot) => [bot.name.trim().toLowerCase(), bot.id]))
  for (const route of routes) {
    const action = route.action
    if (
      action.kind === 'run_command' ||
      action.kind === 'run_automation' ||
      action.kind === 'emit_event'
    ) {
      return false
    }
    if (action.kind === 'wake_bot') {
      const raw = action.botId.trim().toLowerCase()
      if (raw === '$manager' || raw === '$dept_head') {
        continue
      }
      if (raw === '$chief') {
        return false
      }
      const resolved = allowedBotIds.has(action.botId) ? action.botId : byName.get(raw)
      if (!resolved || !allowedBotIds.has(resolved)) {
        return false
      }
    }
    if (action.kind === 'upsert_card' || action.kind === 'patch_card') {
      if (action.shared || !action.ownerBotId || !allowedBotIds.has(action.ownerBotId)) {
        return false
      }
    }
  }
  return true
}

function hasDelegationGrant(
  delegation: PelagoDelegationRecord | null,
  scope: PelagoDelegationGrantScope
): boolean {
  return Boolean(delegation && delegation.grantScopes.includes(scope))
}

/** Pure governance policy evaluator — 100% deterministic and unit-tested. */
export function evaluatePelagoGovernanceAccess(
  input: PelagoGovernanceEvalInput
): PelagoGovernanceDecision {
  if (input.isOwnerCaller) {
    return {
      verdict: 'allow',
      actorKind: 'owner',
      actorBot: null,
      authorizedByBotId: null,
      delegationId: null
    }
  }
  const bot = input.callerBot
  if (!bot) {
    return {
      verdict: 'deny',
      message: 'Only the owner or an authorized Pelago bot can modify governance configuration.'
    }
  }
  // Gate 1: Owner Provenance — never let external untrusted messages mutate system governance.
  if (!input.turnActsForOwner) {
    return {
      verdict: 'deny',
      message:
        'Governance changes are refused during externally triggered turns. Ask your owner directly to perform this configuration.'
    }
  }
  // Anti-self-escalation: bots may never modify governancePolicy or grant themselves high-risk powers.
  if (input.request.touchesPrivilegePolicy) {
    return {
      verdict: 'deny',
      message:
        'Only your human owner can change the governance policy mode (A/B/C) or grant Chief/high-risk authority.'
    }
  }

  const { action, targetBotId, eventRoutes } = input.request
  const deny = (message: string): PelagoGovernanceDecision => ({ verdict: 'deny', message })
  const auth = effectiveBotAuthority(bot, input.policy)
  const delegation = input.activeDelegation
  const authMeta = {
    actorKind: 'bot' as const,
    actorBot: bot,
    authorizedByBotId: delegation?.issuerBotId ?? null,
    delegationId: delegation?.delegationId ?? null
  }
  const direct = (): PelagoGovernanceDecision => ({
    verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow',
    ...authMeta,
    authorizedByBotId: null,
    delegationId: null
  })

  // Shared Hub actions
  if (
    action === 'shared_soul.set' ||
    action === 'shared_defaults.set' ||
    action === 'shared_memory.edit' ||
    action === 'shared_memory.undo'
  ) {
    const allowedByRole = auth.manageSharedHub
    const allowedByGrant = hasDelegationGrant(delegation, 'manage_shared_hub')
    if (!allowedByRole && !allowedByGrant) {
      return deny(
        `${bot.name} does not have Shared Hub governance permission. Escalate to your manager or Chief of Staff.`
      )
    }
    return allowedByRole
      ? direct()
      : { verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow', ...authMeta }
  }

  // Event Engine rule actions
  if (
    action === 'event_rule.upsert' ||
    action === 'event_rule.toggle' ||
    action === 'event_rule.delete'
  ) {
    const hasShell = routesContainShellCommand(eventRoutes)
    if (auth.manageEventRules) {
      return hasShell && auth.requiresOwnerApprovalForShellRules
        ? { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
        : direct()
    }
    if (input.request.requireGlobalEventRules) {
      return deny(
        `${bot.name} requires global event-rule governance permission for this operation.`
      )
    }
    if (auth.manageScopedEventRules) {
      const subtree = new Set([bot.id, ...listSubtreeBotIds(input.bots, bot.id, input.departments)])
      return routesStayWithinBotIds(eventRoutes, subtree, input.bots)
        ? direct()
        : deny(
            'Team Leads may only manage non-shell event rules targeting themselves or their subordinate subtree.'
          )
    }
    if (hasDelegationGrant(delegation, 'manage_own_rules')) {
      return routesStayWithinBotIds(eventRoutes, new Set([bot.id]), input.bots)
        ? { verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow', ...authMeta }
        : deny(
            'Your delegated `manage_own_rules` grant only permits non-shell rules targeting yourself or `$manager`.'
          )
    }
    return deny(
      `${bot.name} is not authorized to modify event rules. Escalate to your manager or Chief of Staff.`
    )
  }

  // Department & channel metadata management
  if (
    action === 'department.upsert' ||
    action === 'department.delete' ||
    action === 'department.assign' ||
    action === 'group_meta.set'
  ) {
    if (!auth.manageSharedHub) {
      return deny(
        `${bot.name} does not have permission to restructure departments or channel metadata.`
      )
    }
    if (
      (input.request.promotesHeadBotId || input.request.mutatesDepartmentMembers) &&
      auth.role !== 'chief' &&
      !auth.manageSubordinates
    ) {
      return deny(
        `${bot.name} requires subordinate-management authority to appoint heads or move members.`
      )
    }
    return input.request.promotesHeadBotId === bot.id && auth.role === 'member'
      ? deny(`${bot.name} cannot self-promote to department lead.`)
      : direct()
  }
  if (action === 'department.memory.set') {
    const targetDept = input.request.targetDepartmentId
      ? input.departments?.find((dept) => dept.deptId === input.request.targetDepartmentId)
      : undefined
    return auth.manageSharedHub || targetDept?.headBotId === bot.id
      ? direct()
      : deny(`${bot.name} can only edit MEMORY.md for a department it leads.`)
  }

  // Subordinate configuration & org updates
  if (action === 'bot.configure' || action === 'bot.org.assign') {
    const isSelf = Boolean(targetBotId && targetBotId === bot.id)
    const isSubordinate = Boolean(
      targetBotId && isOrgAncestor(input.bots, bot.id, targetBotId, input.departments)
    )
    if (action === 'bot.configure' && isSelf && hasDelegationGrant(delegation, 'manage_own_soul')) {
      return { verdict: 'allow', ...authMeta }
    }
    if (
      !auth.manageSubordinates ||
      (!isSubordinate && !(auth.role === 'chief' && targetBotId && !isSelf))
    ) {
      return {
        verdict: 'deny',
        message: `${bot.name} can only configure bots inside its subordinate reporting tree.`
      }
    }
    // Team Leads cannot reassign departments, alter lead/head roles, or reparent outside their subtree.
    if (action === 'bot.org.assign' && auth.role !== 'chief') {
      if (input.request.touchesDepartment && !auth.manageSharedHub) {
        return deny(
          `${bot.name} cannot move bots across departments without organization authority.`
        )
      }
      if (input.request.proposedRole && input.request.proposedRole !== 'member') {
        return deny(
          `${bot.name} cannot promote subordinates to role "${input.request.proposedRole}".`
        )
      }
      if (input.request.targetIsLeadOrDeptHead && input.request.proposedRole === 'member') {
        return deny(`${bot.name} cannot demote a Team Lead or department head.`)
      }
      if (input.request.proposedManagerBotId !== undefined) {
        const ownSubtree = new Set([
          bot.id,
          ...listSubtreeBotIds(input.bots, bot.id, input.departments)
        ])
        if (
          !input.request.proposedManagerBotId ||
          !ownSubtree.has(input.request.proposedManagerBotId)
        ) {
          return deny(
            `${bot.name} may only assign reporting lines inside its own subordinate subtree.`
          )
        }
      }
    }
    return {
      verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow',
      ...authMeta,
      authorizedByBotId: null,
      delegationId: null
    }
  }

  // Creating subordinate bots
  if (action === 'bot.create') {
    if (!auth.manageSubordinates) {
      return deny(
        `${bot.name} cannot create subordinate bots. Propose one with \`orca bot create --offer\`.`
      )
    }
    return auth.allowAutoCreateSubordinates && !auth.requiresOwnerApprovalForGlobalConfig
      ? direct()
      : { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
  }
  return deny(`Unsupported governance action: ${action}`)
}
