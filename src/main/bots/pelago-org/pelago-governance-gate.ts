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

import { routesContainShellCommand, routesStayWithinBotIds } from './pelago-governance-route-scope'
export type PelagoGovernanceRequest = {
  action: PelagoGovernanceAction
  /** Target bot ID for subordinate/org mutations, or rule/shared target identifier. */
  targetBotId?: string | null
  /** Target department ID for department metadata or memory mutations. */
  targetDepartmentId?: string | null
  /** Event routes inspected for shell `run_command` or cross-subtree targets. */
  eventRoutes?: readonly ZtcEventRoute[]
  /** Existing routes on a rule being mutated via upsert, preventing subordinate overwrites of privileged routes. */
  existingEventRoutes?: readonly ZtcEventRoute[]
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
  /** True when `bot.configure` changes a bot's permanent default `agent` or `launch` model. */
  touchesDefaultModel?: boolean
  touchesSoul?: boolean
  touchesPaused?: boolean
  touchesSharedInheritance?: boolean
  /** True when an event action (e.g. `events.replay`) requires global `manageEventRules` authority. */
  requireGlobalEventRules?: boolean
  /** True when a pipeline definition or referenced pipeline contains a `shell` gate. */
  pipelineContainsShell?: boolean
  /** True when a pipeline definition contains a `notify_im` sink. */
  pipelineContainsImSink?: boolean
  /** True when a pipeline definition writes to shared cards or company/department memory. */
  pipelineContainsSharedSink?: boolean
  /** Pipeline ownerBotId when scoping Lead governance. */
  pipelineOwnerBotId?: string | null
  /** Distinct bot targets referenced by a pipeline AST for scoped Lead authorization. */
  pipelineBotTargets?: readonly string[]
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

export { routesContainShellCommand } from './pelago-governance-route-scope'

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
    const existingRoutes = input.request.existingEventRoutes
    const hasShell =
      routesContainShellCommand(eventRoutes) ||
      routesContainShellCommand(existingRoutes) ||
      Boolean(input.request.pipelineContainsShell)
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
      return routesStayWithinBotIds(eventRoutes, subtree, input.bots) &&
        routesStayWithinBotIds(existingRoutes, subtree, input.bots)
        ? direct()
        : deny(
            'Team Leads may only manage non-shell event rules targeting themselves or their subordinate subtree.'
          )
    }
    if (hasDelegationGrant(delegation, 'manage_own_rules')) {
      const selfOnly = new Set([bot.id])
      return routesStayWithinBotIds(eventRoutes, selfOnly, input.bots) &&
        routesStayWithinBotIds(existingRoutes, selfOnly, input.bots)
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
    if (action === 'bot.configure' && isSelf) {
      if (input.request.touchesPaused || input.request.touchesSharedInheritance) {
        return deny(`${bot.name} cannot change its own pause state or shared inheritance flags.`)
      }
      const ownSoul = hasDelegationGrant(delegation, 'manage_own_soul')
      if (input.request.touchesSoul && !ownSoul) {
        return deny(`${bot.name} lacks manage_own_soul to edit its own SOUL.md.`)
      }
      if (input.request.touchesDefaultModel) {
        return { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
      }
      if (ownSoul) {
        return { verdict: 'allow', ...authMeta }
      }
    }
    const canManage =
      auth.manageSubordinates &&
      (isSubordinate || (auth.role === 'chief' && targetBotId && !isSelf))
    if (!canManage) {
      return deny(`${bot.name} can only configure bots inside its subordinate reporting tree.`)
    }
    if (action === 'bot.org.assign' && auth.role !== 'chief') {
      if (input.request.touchesDepartment && !auth.manageSharedHub) {
        return deny(`${bot.name} cannot move bots across departments without org authority.`)
      }
      if (input.request.proposedRole && input.request.proposedRole !== 'member') {
        return deny(`${bot.name} cannot promote subordinates to "${input.request.proposedRole}".`)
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
    const requiresApproval =
      auth.requiresOwnerApprovalForGlobalConfig ||
      (action === 'bot.configure' &&
        Boolean(input.request.touchesDefaultModel) &&
        input.policy !== 'autonomous')
    return {
      verdict: requiresApproval ? 'propose' : 'allow',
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

  // SOP Pipeline definitions (Mode A requires owner approval for any shell-gate pipeline)
  if (action === 'pipeline.upsert' || action === 'pipeline.toggle' || action === 'pipeline.delete') {
    const hasShell = Boolean(input.request.pipelineContainsShell)
    const hasImOrShared =
      Boolean(input.request.pipelineContainsImSink) ||
      Boolean(input.request.pipelineContainsSharedSink)
    if (auth.manageEventRules) {
      return hasShell && auth.requiresOwnerApprovalForShellRules
        ? { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
        : direct()
    }
    if (auth.manageScopedEventRules && !hasShell && !hasImOrShared) {
      const subtree = new Set([bot.id, ...listSubtreeBotIds(input.bots, bot.id, input.departments)])
      const byName = new Map(input.bots.map((b) => [b.name.trim().toLowerCase(), b.id]))
      const ownerOk =
        !input.request.pipelineOwnerBotId || subtree.has(input.request.pipelineOwnerBotId)
      const targets = input.request.pipelineBotTargets ?? []
      const withinTree =
        ownerOk &&
        targets.every((t) => {
          const lower = t.trim().toLowerCase()
          if (lower === '$manager' || lower === '$dept_head') {
            return true
          }
          const resolved = subtree.has(t) ? t : byName.get(lower)
          return Boolean(resolved && subtree.has(resolved))
        })
      if (withinTree) {
        return direct()
      }
    }
    return deny(
      `${bot.name} is not authorized to modify this SOP pipeline. Escalate to Chief of Staff or Owner.`
    )
  }
  return deny(`Unsupported governance action: ${action}`)
}
