// Chief-of-Staff direct company-settings governance rules and clear non-Chief refusal guidance.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { EffectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoDelegationGrantScope } from '../../../shared/ztc-bots/pelago-org-schema'
import { isOrgAncestor, listSubtreeBotIds } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoGovernanceDecision, PelagoGovernanceEvalInput } from './pelago-governance-types'

const CHIEF_ONLY_COMPANY_SETTINGS_HINT =
  'Only the Chief of Staff can change company settings. Explain what you need to the Chief of Staff.'

export type CompanyConfigEvalContext = {
  input: PelagoGovernanceEvalInput
  bot: Bot
  auth: EffectiveBotAuthority
  delegation: PelagoDelegationRecord | null
  authMeta: {
    actorKind: 'bot'
    actorBot: Bot
    authorizedByBotId: string | null
    delegationId: string | null
  }
  direct: () => PelagoGovernanceDecision
  deny: (message: string) => PelagoGovernanceDecision
}

function hasDelegationGrant(
  delegation: PelagoDelegationRecord | null,
  scope: PelagoDelegationGrantScope
): boolean {
  return Boolean(delegation && delegation.grantScopes.includes(scope))
}

/**
 * Chief may apply company-level settings directly only when the owner is asking directly in chat
 * during a clean turn (no scheduled task, no manager delegation, no external web/email read)
 * and strict (`approval`) mode is not active. Otherwise Chief stages a single matter approval.
 */
function isChiefDirectCompanyConfig(
  input: PelagoGovernanceEvalInput,
  auth: EffectiveBotAuthority
): boolean {
  return (
    auth.role === 'chief' &&
    input.policy !== 'approval' &&
    input.ownerIsAsking === true &&
    input.turnReadExternalContent !== true
  )
}

function chiefOwnMeta(authMeta: CompanyConfigEvalContext['authMeta']): CompanyConfigEvalContext['authMeta'] {
  return { ...authMeta, authorizedByBotId: null, delegationId: null }
}

export function evaluateSharedHubCompanyConfig(ctx: CompanyConfigEvalContext): PelagoGovernanceDecision {
  const { input, bot, auth, delegation, authMeta, deny } = ctx
  const { action } = input.request
  const allowedByRole = auth.manageSharedHub
  const allowedByGrant = hasDelegationGrant(delegation, 'manage_shared_hub')
  if ((!allowedByRole && !allowedByGrant) || (input.request.chiefOnly && auth.role !== 'chief')) {
    return deny(
      `${bot.name} does not have Shared Hub governance permission. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
    )
  }
  // Notes for everybody are the chief's daily work, by the clock too; only taking notes away counts as a setting.
  const isNote = action === 'shared_memory.edit' && input.request.removesSharedMemory !== true
  if (auth.role === 'chief' && allowedByRole && !isNote) {
    return {
      verdict: isChiefDirectCompanyConfig(input, auth) ? 'allow' : 'propose',
      ...chiefOwnMeta(authMeta)
    }
  }
  const requiresApproval =
    auth.requiresOwnerApprovalForGlobalConfig ||
    // Files every employee follows: from anybody but the chief they always wait for the owner.
    action === 'shared_skill.edit' ||
    ((action === 'shared_soul.set' || action === 'shared_defaults.set') &&
      input.policy !== 'autonomous')
  return {
    verdict: requiresApproval ? 'propose' : 'allow',
    ...authMeta,
    ...(allowedByRole ? { authorizedByBotId: null, delegationId: null } : {})
  }
}

export function evaluateDepartmentCompanyConfig(ctx: CompanyConfigEvalContext): PelagoGovernanceDecision {
  const { input, bot, auth, authMeta, direct, deny } = ctx
  const { action } = input.request
  if (action === 'department.memory.set') {
    const targetDept = input.request.targetDepartmentId
      ? input.departments?.find((dept) => dept.deptId === input.request.targetDepartmentId)
      : undefined
    const canEdit = auth.manageSharedHub || targetDept?.headBotId === bot.id
    if (!canEdit) {
      return deny(
        `${bot.name} can only edit MEMORY.md for a department it leads. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
      )
    }
    return direct()
  }
  if (!auth.manageSharedHub) {
    return deny(
      `${bot.name} does not have permission to restructure departments or channel metadata. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
    )
  }
  if (
    (input.request.promotesHeadBotId || input.request.mutatesDepartmentMembers) &&
    auth.role !== 'chief' &&
    !auth.manageSubordinates
  ) {
    return deny(
      `${bot.name} requires subordinate-management authority to appoint heads or move members. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
    )
  }
  if (input.request.promotesHeadBotId === bot.id && auth.role === 'member') {
    return deny(`${bot.name} cannot self-promote to department lead.`)
  }
  if (auth.role === 'chief') {
    return {
      verdict:
        isChiefDirectCompanyConfig(input, auth) && input.request.deletesChannel !== true
          ? 'allow'
          : 'propose',
      ...chiefOwnMeta(authMeta)
    }
  }
  return input.request.deletesChannel === true
    ? { verdict: 'propose', ...chiefOwnMeta(authMeta) }
    : direct()
}

export function evaluateSubordinateCompanyConfig(ctx: CompanyConfigEvalContext): PelagoGovernanceDecision {
  const { input, bot, auth, delegation, authMeta, deny } = ctx
  const { action, targetBotId } = input.request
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
      return deny(
        `${bot.name} cannot change its own pause state, description, or shared inheritance flags.`
      )
    }
    const ownSoul = hasDelegationGrant(delegation, 'manage_own_soul')
    if (input.request.touchesSoul && !ownSoul) {
      return deny(`${bot.name} lacks manage_own_soul to edit its own SOUL.md.`)
    }
    if (input.request.touchesDefaultModel) {
      return { verdict: 'propose', ...chiefOwnMeta(authMeta) }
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
    (isSubordinate || (auth.role === 'chief' && Boolean(targetBotId) && !isSelf))
  if (!canManage) {
    return deny(
      `${bot.name} can only configure bots inside its subordinate reporting tree. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
    )
  }
  if (action === 'bot.private_memory.write' || action === 'bot.private_skill.write') {
    // Hierarchical subordinate private memory/skill writes ALWAYS stage for founder approval.
    return { verdict: 'propose', ...chiefOwnMeta(authMeta) }
  }
  if (action === 'bot.org.assign' && auth.role !== 'chief') {
    if (input.request.touchesDepartment && !auth.manageSharedHub) {
      return deny(
        `${bot.name} cannot move bots across departments without org authority. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
      )
    }
    if (input.request.proposedRole && input.request.proposedRole !== 'member') {
      return deny(
        `${bot.name} cannot promote subordinates to "${input.request.proposedRole}". ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
      )
    }
    if (input.request.targetIsLeadOrDeptHead && input.request.proposedRole === 'member') {
      return deny(
        `${bot.name} cannot demote a Team Lead or department head. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
      )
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
          `${bot.name} may only assign reporting lines inside its own subordinate subtree. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
        )
      }
    }
  }
  if (auth.role === 'chief') {
    return {
      verdict: isChiefDirectCompanyConfig(input, auth) ? 'allow' : 'propose',
      ...chiefOwnMeta(authMeta)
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
    ...chiefOwnMeta(authMeta)
  }
}

export function evaluateBotCreateCompanyConfig(ctx: CompanyConfigEvalContext): PelagoGovernanceDecision {
  const { input, bot, auth, authMeta, direct, deny } = ctx
  if (!auth.manageSubordinates) {
    return deny(
      `${bot.name} cannot create subordinate bots. ${CHIEF_ONLY_COMPANY_SETTINGS_HINT}`
    )
  }
  if (auth.role === 'chief') {
    return {
      verdict: auth.allowAutoCreateSubordinates && isChiefDirectCompanyConfig(input, auth)
        ? 'allow'
        : 'propose',
      ...chiefOwnMeta(authMeta)
    }
  }
  return auth.allowAutoCreateSubordinates && !auth.requiresOwnerApprovalForGlobalConfig
    ? direct()
    : { verdict: 'propose', ...chiefOwnMeta(authMeta) }
}

const CHIEF_ONLY_EMERGENCY_STOP_HINT =
  'Only the owner or Chief of Staff can stop or resume all automatic runs. Ask the Chief of Staff.'

/**
 * Global automation emergency stop / resume policy:
 * - Owner: always allowed (handled upstream before this function).
 * - Chief of Staff:
 *   - Stop: allowed directly in balanced/autonomous mode during owner-acting turns (including
 *     scheduled or delegated tasks), unless external untrusted content was read or strict
 *     `approval` mode is active (in which case it stages an owner approval proposal).
 *   - Resume: ONLY allowed when the owner is asking directly in chat (`ownerIsAsking === true`);
 *     explicitly DENIED during scheduled or delegated tasks. Stages approval in strict mode or
 *     after reading external untrusted content.
 * - All other employees (Team Leads & members): DENIED and told to ask the Chief of Staff.
 */
export function evaluateEmergencyStopCompanyConfig(
  ctx: CompanyConfigEvalContext
): PelagoGovernanceDecision {
  const { input, bot, auth, authMeta, deny } = ctx
  if (auth.role !== 'chief') {
    return deny(`${bot.name} cannot change the global automation stop switch. ${CHIEF_ONLY_EMERGENCY_STOP_HINT}`)
  }
  if (input.request.action === 'automation.emergency_resume') {
    if (input.ownerIsAsking !== true) {
      return deny(
        'Chief of Staff can only resume all automatic runs when the owner asks directly in chat, not during a scheduled or delegated task.'
      )
    }
    return {
      verdict: isChiefDirectCompanyConfig(input, auth) ? 'allow' : 'propose',
      ...chiefOwnMeta(authMeta)
    }
  }
  // `automation.emergency_stop`: Chief may stop even during scheduled or delegated tasks,
  // while still honoring strict (`approval`) mode and external-content taint checks.
  const canStopDirect =
    input.policy !== 'approval' && input.turnReadExternalContent !== true
  return {
    verdict: canStopDirect ? 'allow' : 'propose',
    ...chiefOwnMeta(authMeta)
  }
}
