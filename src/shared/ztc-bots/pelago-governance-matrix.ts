// Single authoritative explainable governance permission matrix evaluator for Pelago hierarchy.
import { effectiveBotAuthority } from './pelago-org-authority'
import type { PelagoBotOrg, PelagoGovernancePolicy, PelagoOrgRole } from './pelago-org-schema'
import { normalizeBotOrg } from './pelago-org-tree'

export const PELAGO_GOVERNANCE_MATRIX_ACTIONS = [
  'subordinate.inspect',
  'subordinate.soul.write',
  'subordinate.description.write',
  'subordinate.private_memory.write',
  'subordinate.private_skill.write',
  'bot.configure.flags',
  'bot.configure.model',
  'bot.org.assign',
  'bot.create',
  'department.upsert',
  'department.memory.set',
  'shared_soul.set',
  'shared_defaults.set',
  'shared_memory.edit',
  'shared_memory.undo',
  'shared_skill.edit',
  'event_rule.upsert'
] as const

export type PelagoGovernanceMatrixAction = (typeof PELAGO_GOVERNANCE_MATRIX_ACTIONS)[number]

export type PelagoGovernanceMatrixEffect = 'direct' | 'staged_approval' | 'approval' | 'denied'

export type PelagoGovernanceMatrixScope =
  | 'any_bot'
  | 'any_subordinate'
  | 'subtree'
  | 'department_head'
  | 'global'
  | 'none'

export type PelagoGovernanceMatrixEntry = {
  action: PelagoGovernanceMatrixAction
  effect: PelagoGovernanceMatrixEffect
  scope: PelagoGovernanceMatrixScope
  explanation: string
}

export type PelagoGovernanceMatrixResult = {
  actorKind: 'owner' | 'bot'
  botId: string | null
  botName: string | null
  role: 'owner' | PelagoOrgRole
  policy: PelagoGovernancePolicy
  entries: PelagoGovernanceMatrixEntry[]
}

export type MatrixBotLike = { id?: string; name?: string; org?: PelagoBotOrg }
export type MatrixDepartmentLike = { headBotId?: string | null }
const makeEntry = (
  action: PelagoGovernanceMatrixAction, effect: PelagoGovernanceMatrixEffect,
  scope: PelagoGovernanceMatrixScope, explanation: string
): PelagoGovernanceMatrixEntry => ({ action, effect, scope, explanation })

function ownerEntries(): PelagoGovernanceMatrixEntry[] {
  return PELAGO_GOVERNANCE_MATRIX_ACTIONS.map((action) =>
    makeEntry(
      action, 'direct',
      action.startsWith('subordinate.') || action.startsWith('bot.') ? 'any_bot' : 'global',
      'Founder/owner direct desktop action applies immediately without self-approval.'
    )
  )
}

/** Evaluates every governed action for `bot` (or `null` for founder/owner) under `policy`. */
export function buildPelagoGovernanceMatrix(
  bot: MatrixBotLike | null, policy: PelagoGovernancePolicy = 'balanced',
  departments?: readonly MatrixDepartmentLike[]
): PelagoGovernanceMatrixResult {
  if (!bot) {
    return { actorKind: 'owner', botId: null, botName: null, role: 'owner', policy, entries: ownerEntries() }
  }
  const org = normalizeBotOrg(bot)
  const auth = effectiveBotAuthority(bot, policy)
  const headsDepartment =
    Boolean(bot.id) && Boolean(departments?.some((dept) => dept.headBotId === bot.id))
  const subScope: PelagoGovernanceMatrixScope = !auth.manageSubordinates
    ? 'none'
    : auth.role === 'chief'
      ? 'any_subordinate'
      : 'subtree'
  const subScopeLabel = subScope === 'any_subordinate' ? 'any subordinate' : 'subordinate subtree'
  const globalEffect: PelagoGovernanceMatrixEffect = auth.requiresOwnerApprovalForGlobalConfig
    ? 'approval'
    : 'direct'

  const chiefCleanDirect = auth.role === 'chief' && policy !== 'approval'
  const stagedSubordinateEntry = (
    action: PelagoGovernanceMatrixAction,
    noun: string,
    chiefDirect = false
  ): PelagoGovernanceMatrixEntry =>
    !auth.manageSubordinates
      ? makeEntry(
          action,
          'denied',
          'none',
          `Only upper-tier managers (Chief/Lead) may stage ${noun} changes for subordinates.`
        )
      : chiefDirect && chiefCleanDirect
        ? makeEntry(
            action,
            'direct',
            subScope,
            `Chief updates ${noun} for ${subScopeLabel} directly with audit rollback when the owner asks in chat without external reads; asks once otherwise.`
          )
        : makeEntry(
            action,
            'staged_approval',
            subScope,
            `Writes complete staged ${noun} for ${subScopeLabel} immediately; live version stays unchanged until founder approves to activate.`
          )

  const entries: PelagoGovernanceMatrixEntry[] = [
    auth.manageSubordinates
      ? makeEntry('subordinate.inspect', 'direct', subScope, `Direct read access to SOUL.md, description, scrubbed private memory, and private skills for ${subScopeLabel}.`)
      : makeEntry('subordinate.inspect', 'denied', 'none', 'Members cannot inspect peers, superiors, or other bots.'),
    stagedSubordinateEntry('subordinate.soul.write', 'SOUL.md', true),
    stagedSubordinateEntry('subordinate.description.write', 'roster description', true),
    stagedSubordinateEntry('subordinate.private_memory.write', 'private MEMORY.md / memory topics'),
    stagedSubordinateEntry('subordinate.private_skill.write', 'private SKILL.md'),
    auth.manageSubordinates
      ? makeEntry('bot.configure.flags', globalEffect, subScope, globalEffect === 'approval'
          ? `Pause and shared-inheritance flag changes for ${subScopeLabel} queue for founder approval (Mode C).`
          : `Pause and shared-inheritance flag changes for ${subScopeLabel} apply directly with audit rollback.`)
      : makeEntry('bot.configure.flags', 'denied', 'none', 'Only upper-tier managers may update subordinate pause or inheritance flags.'),
    auth.manageSubordinates
      ? makeEntry(
          'bot.configure.model',
          chiefCleanDirect || policy === 'autonomous' ? 'direct' : 'approval',
          subScope,
          chiefCleanDirect
            ? `Chief updates permanent default models for ${subScopeLabel} directly within department policy when the owner asks in chat without external reads; asks once otherwise.`
            : policy === 'autonomous'
              ? `Permanent default model updates for ${subScopeLabel} apply directly in Mode B (autonomous) within department policy.`
              : `Permanent default model updates for ${subScopeLabel} require founder approval.`
        )
      : makeEntry('bot.configure.model', 'denied', 'none', 'Only upper-tier managers may change subordinate default models.'),
    auth.manageSubordinates
      ? makeEntry('bot.org.assign', globalEffect, subScope, globalEffect === 'approval'
          ? `Reporting-line updates for ${subScopeLabel} queue for founder approval (Mode C).`
          : auth.role === 'chief'
            ? 'May assign reporting lines and non-chief roles directly with audit rollback when the owner asks in chat without external reads; asks once otherwise.'
            : 'May reassign member reporting lines inside own subtree directly with audit rollback.')
      : makeEntry('bot.org.assign', 'denied', 'none', 'Members cannot modify org reporting lines.'),
    !auth.manageSubordinates
      ? makeEntry('bot.create', 'denied', 'none', 'Members cannot create subordinate bots directly.')
      : auth.allowAutoCreateSubordinates && !auth.requiresOwnerApprovalForGlobalConfig
        ? makeEntry(
            'bot.create',
            'direct',
            subScope,
            auth.role === 'chief'
              ? 'Chief creates subordinate bots directly with audit rollback when the owner asks in chat without external reads; asks once otherwise.'
              : 'May create subordinate bots directly with audit rollback.'
          )
        : makeEntry(
            'bot.create',
            'approval',
            subScope,
            'Subordinate bot creation queues for founder approval.'
          ),
    auth.manageSharedHub
      ? makeEntry(
          'department.upsert',
          globalEffect,
          'global',
          globalEffect === 'approval'
            ? 'Department creation and updates queue for founder approval (Mode C).'
            : 'Department creation and updates apply directly with audit rollback.'
        )
      : makeEntry(
          'department.upsert',
          'denied',
          'none',
          'Requires org/shared-hub management authority.'
        ),
    auth.manageSharedHub || headsDepartment
      ? makeEntry(
          'department.memory.set',
          globalEffect,
          auth.manageSharedHub ? 'global' : 'department_head',
          globalEffect === 'approval'
            ? 'Department MEMORY.md edits queue for founder approval (Mode C).'
            : auth.manageSharedHub
              ? 'May update department MEMORY.md directly with audit rollback.'
              : 'May update MEMORY.md directly for departments you head.'
        )
      : makeEntry(
          'department.memory.set',
          'denied',
          'none',
          'Only Chief or the department head may edit department MEMORY.md.'
        ),
    auth.manageSharedHub
      ? makeEntry(
          'shared_soul.set',
          chiefCleanDirect || policy === 'autonomous' ? 'direct' : 'staged_approval',
          'global',
          chiefCleanDirect
            ? 'Chief updates global shared SOUL.md directly with audit rollback when the owner asks in chat without external reads; stages for approval otherwise.'
            : policy === 'autonomous'
              ? 'Global shared SOUL.md edits apply directly in Mode B (autonomous) with audit rollback.'
              : 'Global shared SOUL.md edits stage a Before -> After diff and require founder approval to activate.'
        )
      : makeEntry('shared_soul.set', 'denied', 'none', 'Requires Shared Hub management authority.'),
    auth.manageSharedHub
      ? makeEntry(
          'shared_defaults.set',
          chiefCleanDirect || policy === 'autonomous' ? 'direct' : 'staged_approval',
          'global',
          chiefCleanDirect
            ? 'Chief updates global shared defaults directly with audit rollback when the owner asks in chat without external reads; stages for approval otherwise (privilege policy changes remain founder-only).'
            : policy === 'autonomous'
              ? 'Global shared defaults edits apply directly in Mode B (autonomous) with audit rollback (privilege policy changes remain founder-only).'
              : 'Global shared defaults edits stage a Before -> After diff and require founder approval to activate (privilege policy changes remain founder-only).'
        )
      : makeEntry('shared_defaults.set', 'denied', 'none', 'Requires Shared Hub management authority.'),
    auth.manageSharedHub
      ? makeEntry(
          'shared_memory.edit',
          globalEffect,
          'global',
          globalEffect === 'approval'
            ? 'Shared Brain MEMORY.md and topic edits queue for founder approval (Mode C).'
            : 'Shared Brain MEMORY.md and topic edits apply directly with secret blocking and scrubbed audit snapshots.'
        )
      : makeEntry('shared_memory.edit', 'denied', 'none', 'Requires Shared Hub management authority.'),
    auth.manageSharedHub
      ? makeEntry(
          'shared_memory.undo',
          globalEffect,
          'global',
          globalEffect === 'approval'
            ? 'Shared Brain MEMORY.md undo operations queue for founder approval (Mode C).'
            : 'Shared Brain MEMORY.md undo applies directly with scrubbed audit snapshots.'
        )
      : makeEntry('shared_memory.undo', 'denied', 'none', 'Requires Shared Hub management authority.'),
    auth.manageSharedHub
      ? makeEntry(
          'shared_skill.edit',
          chiefCleanDirect ? 'direct' : 'staged_approval',
          'global',
          chiefCleanDirect
            ? 'Chief adds and removes shared skills directly with audit rollback when the owner asks in chat without external reads; stages for approval otherwise.'
            : 'Adding or removing shared skills stages every file and requires founder approval to activate.'
        )
      : makeEntry('shared_skill.edit', 'denied', 'none', 'Requires Shared Hub management authority.'),
    auth.manageEventRules
      ? makeEntry(
          'event_rule.upsert',
          globalEffect,
          'global',
          auth.requiresOwnerApprovalForShellRules
            ? 'Non-shell event rules follow global mode; shell command routes require founder approval.'
            : 'Event rules (including shell routes) apply directly with audit rollback.'
        )
      : auth.manageScopedEventRules
        ? makeEntry(
            'event_rule.upsert',
            globalEffect,
            'subtree',
            globalEffect === 'approval'
              ? 'Scoped non-shell event rules within subtree queue for founder approval (Mode C).'
              : 'Scoped non-shell event rules within self/subtree apply directly; shell routes denied.'
          )
        : makeEntry(
            'event_rule.upsert',
            'denied',
            'none',
            'Requires event-rule authority or a delegated manage_own_rules grant.'
          )
  ]

  return {
    actorKind: 'bot',
    botId: bot.id ?? null,
    botName: bot.name ?? null,
    role: org.role,
    policy,
    entries
  }
}

export function formatPelagoGovernanceMatrixText(matrix: PelagoGovernanceMatrixResult): string {
  const actor =
    matrix.actorKind === 'owner'
      ? 'owner'
      : `${matrix.botName ?? matrix.botId ?? 'bot'} <${matrix.role}>`
  const header = `Pelago Governance Permission Matrix (actor=${actor}, policy=${matrix.policy})`
  const rows = matrix.entries.map(
    (entry) =>
      `- ${entry.action.padEnd(32)} [${entry.effect}] (${entry.scope}) — ${entry.explanation}`
  )
  return [header, ...rows].join('\n')
}
