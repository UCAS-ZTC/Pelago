// Unified governance authorization gate for Pelago Bot self-configuration and hierarchical authority.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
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
  /** Event routes inspected for shell `run_command` or cross-subtree targets. */
  eventRoutes?: readonly ZtcEventRoute[]
  /** True when the request tries to modify `governancePolicy` or elevate high-risk authority. */
  touchesPrivilegePolicy?: boolean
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
      if (raw === '$manager') {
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
  const auth = effectiveBotAuthority(bot, input.policy)
  const delegation = input.activeDelegation
  const authMeta = {
    actorKind: 'bot' as const,
    actorBot: bot,
    authorizedByBotId: delegation?.issuerBotId ?? null,
    delegationId: delegation?.delegationId ?? null
  }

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
      return {
        verdict: 'deny',
        message: `${bot.name} does not have Shared Hub governance permission. Escalate to your manager or Chief of Staff.`
      }
    }
    return {
      verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow',
      ...authMeta,
      authorizedByBotId: allowedByRole ? null : (delegation?.issuerBotId ?? null),
      delegationId: allowedByRole ? null : (delegation?.delegationId ?? null)
    }
  }

  // Event Engine rule actions
  if (
    action === 'event_rule.upsert' ||
    action === 'event_rule.toggle' ||
    action === 'event_rule.delete'
  ) {
    const hasShell = routesContainShellCommand(eventRoutes)
    if (auth.manageEventRules) {
      if (hasShell && auth.requiresOwnerApprovalForShellRules) {
        return { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
      }
      return {
        verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow',
        ...authMeta,
        authorizedByBotId: null,
        delegationId: null
      }
    }
    if (input.request.requireGlobalEventRules) {
      return {
        verdict: 'deny',
        message: `${bot.name} requires global event-rule governance permission for this operation.`
      }
    }
    if (auth.manageScopedEventRules) {
      const subtree = new Set([bot.id, ...listSubtreeBotIds(input.bots, bot.id)])
      if (!routesStayWithinBotIds(eventRoutes, subtree, input.bots)) {
        return {
          verdict: 'deny',
          message:
            'Team Leads may only manage non-shell event rules targeting themselves or their subordinate subtree.'
        }
      }
      return {
        verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow',
        ...authMeta,
        authorizedByBotId: null,
        delegationId: null
      }
    }
    if (hasDelegationGrant(delegation, 'manage_own_rules')) {
      const ownScope = new Set([bot.id])
      if (!routesStayWithinBotIds(eventRoutes, ownScope, input.bots)) {
        return {
          verdict: 'deny',
          message:
            'Your delegated `manage_own_rules` grant only permits non-shell rules targeting yourself or `$manager`.'
        }
      }
      return {
        verdict: auth.requiresOwnerApprovalForGlobalConfig ? 'propose' : 'allow',
        ...authMeta
      }
    }
    return {
      verdict: 'deny',
      message: `${bot.name} is not authorized to modify event rules. Escalate to your manager or Chief of Staff.`
    }
  }

  // Subordinate configuration & org updates
  if (action === 'bot.configure' || action === 'bot.org.assign') {
    const isSelf = Boolean(targetBotId && targetBotId === bot.id)
    const isSubordinate = Boolean(targetBotId && isOrgAncestor(input.bots, bot.id, targetBotId))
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
    // Team Leads cannot promote subordinates out of `member` or reparent them outside their subtree.
    if (action === 'bot.org.assign' && auth.role !== 'chief') {
      if (input.request.proposedRole && input.request.proposedRole !== 'member') {
        return {
          verdict: 'deny',
          message: `${bot.name} cannot promote subordinates to role "${input.request.proposedRole}".`
        }
      }
      if (input.request.proposedManagerBotId !== undefined) {
        const ownSubtree = new Set([bot.id, ...listSubtreeBotIds(input.bots, bot.id)])
        if (
          !input.request.proposedManagerBotId ||
          !ownSubtree.has(input.request.proposedManagerBotId)
        ) {
          return {
            verdict: 'deny',
            message: `${bot.name} may only assign reporting lines inside its own subordinate subtree.`
          }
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
      return {
        verdict: 'deny',
        message: `${bot.name} cannot create subordinate bots. Propose one with \`orca bot create --offer\`.`
      }
    }
    return {
      verdict:
        auth.allowAutoCreateSubordinates && !auth.requiresOwnerApprovalForGlobalConfig
          ? 'allow'
          : 'propose',
      ...authMeta,
      authorizedByBotId: null,
      delegationId: null
    }
  }

  return { verdict: 'deny', message: `Unsupported governance action: ${action}` }
}
