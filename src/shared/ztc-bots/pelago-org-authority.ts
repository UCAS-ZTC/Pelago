// Role-based authority derivation and Principle of Attenuation checks for Pelago Bot hierarchy.
import type {
  PelagoBotOrg,
  PelagoDelegationGrantScope,
  PelagoGovernancePolicy,
  PelagoOrgRole
} from './pelago-org-schema'
import type { PelagoDepartmentRecord } from './pelago-department-schema'
import {
  type OrgBotLike,
  isOrgAncestor,
  normalizeBotOrg,
  resolveEscalationTargetBot
} from './pelago-org-tree'

export type EffectiveBotAuthority = {
  role: PelagoOrgRole
  policy: PelagoGovernancePolicy
  manageSharedHub: boolean
  manageEventRules: boolean
  manageScopedEventRules: boolean
  manageSubordinates: boolean
  allowShellEventRules: boolean
  allowAutoCreateSubordinates: boolean
  /** May turn to the owner unasked; ask `mayContactOwner`, which also knows whether anybody stands between. */
  contactOwner: boolean
  requiresOwnerApprovalForGlobalConfig: boolean
  requiresOwnerApprovalForShellRules: boolean
}

export function effectiveBotAuthority(
  bot: { org?: PelagoBotOrg },
  policy: PelagoGovernancePolicy = 'balanced'
): EffectiveBotAuthority {
  const org = normalizeBotOrg(bot)
  const overrides = org.authority
  const isChief = org.role === 'chief'
  const isLead = org.role === 'lead'

  const manageSharedHub = overrides.manageSharedHub ?? isChief
  const manageEventRules = overrides.manageEventRules ?? isChief
  const manageScopedEventRules = manageEventRules || isLead
  const manageSubordinates = overrides.manageSubordinates ?? (isChief || isLead)

  const allowShellEventRules =
    overrides.allowShellEventRules ?? (isChief && policy === 'autonomous')
  const allowAutoCreateSubordinates =
    overrides.allowAutoCreateSubordinates ?? (isChief && policy !== 'approval')

  return {
    role: org.role,
    policy,
    manageSharedHub,
    manageEventRules,
    manageScopedEventRules,
    manageSubordinates,
    allowShellEventRules,
    allowAutoCreateSubordinates,
    contactOwner: overrides.contactOwner ?? isChief,
    requiresOwnerApprovalForGlobalConfig: policy === 'approval',
    requiresOwnerApprovalForShellRules: !allowShellEventRules || policy === 'approval'
  }
}

/** Whether an employee may turn to the owner unasked. The chief may, and whoever the owner names; everybody else's
 *  matters go to their manager. With nobody above them there is nobody else to ask. */
export function mayContactOwner(
  bot: OrgBotLike,
  bots: readonly OrgBotLike[],
  departments?: readonly PelagoDepartmentRecord[]
): boolean {
  return (
    effectiveBotAuthority(bot).contactOwner ||
    resolveEscalationTargetBot(bots, bot.id, departments) === null
  )
}

/** Whose profile, memory and work files a manager may read: the chief everybody's, others those below them. */
export function managerMayReadEmployee(
  manager: OrgBotLike,
  target: Pick<OrgBotLike, 'id'>,
  bots: readonly OrgBotLike[],
  departments: readonly PelagoDepartmentRecord[]
): boolean {
  const authority = effectiveBotAuthority(manager)
  return (
    manager.id !== target.id &&
    authority.manageSubordinates &&
    (authority.role === 'chief' || isOrgAncestor(bots, manager.id, target.id, departments))
  )
}

/** Whether `issuer` may delegate a temporary `scope` to a subordinate (Principle of Attenuation). */
export function canIssuerDelegateGrant(
  issuer: { org?: PelagoBotOrg },
  scope: PelagoDelegationGrantScope,
  policy: PelagoGovernancePolicy = 'balanced'
): boolean {
  const auth = effectiveBotAuthority(issuer, policy)
  switch (scope) {
    case 'manage_shared_hub':
      return auth.manageSharedHub
    case 'manage_own_rules':
      return auth.manageScopedEventRules
    case 'manage_own_soul':
      return auth.manageSubordinates
  }
}
