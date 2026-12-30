// Unified governance authorization gate for Pelago Bot self-configuration and hierarchical authority.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoDelegationGrantScope } from '../../../shared/ztc-bots/pelago-org-schema'
import { isOrgAncestor, listSubtreeBotIds } from '../../../shared/ztc-bots/pelago-org-tree'

import { evaluatePipelineGovernanceAccess } from './pelago-governance-pipeline-scope'
import { routesContainShellCommand, routesStayWithinBotIds } from './pelago-governance-route-scope'
import type {
  PelagoGovernanceDecision,
  PelagoGovernanceEvalInput,
  PelagoGovernanceRequest
} from './pelago-governance-types'

export type { PelagoGovernanceDecision, PelagoGovernanceEvalInput, PelagoGovernanceRequest }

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
    const requiresApproval =
      auth.requiresOwnerApprovalForGlobalConfig ||
      ((action === 'shared_soul.set' || action === 'shared_defaults.set') &&
        input.policy !== 'autonomous')
    return {
      verdict: requiresApproval ? 'propose' : 'allow',
      ...authMeta,
      ...(allowedByRole ? { authorizedByBotId: null, delegationId: null } : {})
    }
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
    const selfOnly = new Set([bot.id])
    const onlyThemselves =
      routesStayWithinBotIds(eventRoutes, selfOnly, input.bots) &&
      routesStayWithinBotIds(existingRoutes, selfOnly, input.bots)
    if (hasDelegationGrant(delegation, 'manage_own_rules')) {
      return onlyThemselves
        ? { verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow', ...authMeta }
        : deny(
            'Your delegated `manage_own_rules` grant only permits non-shell rules targeting yourself or `$manager`.'
          )
    }
    // "Tell me when the backup is done": a rule that wakes only the one who writes it. Editing or removing
    // one they created themselves needs no second yes in balanced mode; touching an owner-created or another
    // employee's rule asks the owner first.
    if (onlyThemselves && !hasShell && (eventRoutes?.length || existingRoutes?.length)) {
      const isExistingRule = input.request.existingEventRuleCreatorBotId !== undefined
      const createdBySelf = input.request.existingEventRuleCreatorBotId === bot.id
      const settled = isExistingRule
        ? createdBySelf && !auth.requiresOwnerApprovalForGlobalConfig
        : input.ownerIsAsking === true && !auth.requiresOwnerApprovalForGlobalConfig
      return { verdict: settled ? 'allow' : 'propose', ...authMeta }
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

  // Subordinate configuration, org updates, and staged private memory / skill writes
  if (
    action === 'bot.configure' ||
    action === 'bot.org.assign' ||
    action === 'bot.private_memory.write' ||
    action === 'bot.private_skill.write'
  ) {
    const isSelf = Boolean(targetBotId && targetBotId === bot.id)
    const isSubordinate = Boolean(
      targetBotId && isOrgAncestor(input.bots, bot.id, targetBotId, input.departments)
    )
    if (action === 'bot.configure' && isSelf) {
      if (
        input.request.touchesPaused ||
        input.request.touchesSharedInheritance ||
        input.request.touchesDescription
      ) {
        return deny(`${bot.name} cannot change its own pause state, description, or shared inheritance flags.`)
      }
      const ownSoul = hasDelegationGrant(delegation, 'manage_own_soul')
      if (input.request.touchesSoul && !ownSoul) {
        return deny(`${bot.name} lacks manage_own_soul to edit its own SOUL.md.`)
      }
      if (input.request.touchesDefaultModel) {
        return { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
      }
      if (ownSoul) {
        return {
          verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow',
          ...authMeta
        }
      }
    }
    const canManage =
      auth.manageSubordinates &&
      (isSubordinate || (auth.role === 'chief' && targetBotId && !isSelf))
    if (!canManage) {
      return deny(`${bot.name} can only configure bots inside its subordinate reporting tree.`)
    }
    if (action === 'bot.private_memory.write' || action === 'bot.private_skill.write') {
      // Hierarchical subordinate writes ALWAYS stage the written version for founder approval to activate.
      return {
        verdict: 'propose',
        ...authMeta,
        authorizedByBotId: null,
        delegationId: null
      }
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
    const requiresStagedApproval =
      action === 'bot.configure' &&
      Boolean(input.request.touchesSoul || input.request.touchesDescription)
    const requiresApproval =
      requiresStagedApproval ||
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
        `${bot.name} cannot create subordinate bots. Propose one with \`pelago bot create --offer\`.`
      )
    }
    return auth.allowAutoCreateSubordinates && !auth.requiresOwnerApprovalForGlobalConfig
      ? direct()
      : { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
  }

  // SOP Pipeline definitions (Mode A requires owner approval for shell/remote/schedule pipelines)
  if (
    action === 'pipeline.upsert' ||
    action === 'pipeline.toggle' ||
    action === 'pipeline.delete'
  ) {
    return evaluatePipelineGovernanceAccess({
      bot,
      auth,
      bots: input.bots,
      departments: input.departments,
      request: input.request,
      ownerIsAsking: input.ownerIsAsking,
      authMeta,
      direct,
      deny
    })
  }
  if (action === 'automation.limits.update') {
    return { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
  }
  return deny(`Unsupported governance action: ${action}`)
}
