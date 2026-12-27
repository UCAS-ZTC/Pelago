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

export type MatrixBotLike = {
  id?: string
  name?: string
  org?: PelagoBotOrg
}

function ownerEntries(): PelagoGovernanceMatrixEntry[] {
  return PELAGO_GOVERNANCE_MATRIX_ACTIONS.map((action) => ({
    action,
    effect: 'direct',
    scope: action.startsWith('subordinate.') || action.startsWith('bot.') ? 'any_bot' : 'global',
    explanation: 'Founder/owner direct desktop action applies immediately without self-approval.'
  }))
}

/** Evaluates every governed action for `bot` (or `null` for founder/owner) under `policy`. */
export function buildPelagoGovernanceMatrix(
  bot: MatrixBotLike | null,
  policy: PelagoGovernancePolicy = 'balanced'
): PelagoGovernanceMatrixResult {
  if (!bot) {
    return {
      actorKind: 'owner',
      botId: null,
      botName: null,
      role: 'owner',
      policy,
      entries: ownerEntries()
    }
  }
  const org = normalizeBotOrg(bot)
  const auth = effectiveBotAuthority(bot, policy)
  const subScope: PelagoGovernanceMatrixScope = !auth.manageSubordinates
    ? 'none'
    : auth.role === 'chief'
      ? 'any_subordinate'
      : 'subtree'
  const subScopeLabel = subScope === 'any_subordinate' ? 'any subordinate' : 'subordinate subtree'
  const globalEffect: PelagoGovernanceMatrixEffect = auth.requiresOwnerApprovalForGlobalConfig
    ? 'approval'
    : 'direct'

  const stagedSubordinateEntry = (
    action: PelagoGovernanceMatrixAction,
    noun: string
  ): PelagoGovernanceMatrixEntry =>
    auth.manageSubordinates
      ? {
          action,
          effect: 'staged_approval',
          scope: subScope,
          explanation: `Writes complete staged ${noun} for ${subScopeLabel} immediately; live version stays unchanged until founder approves to activate.`
        }
      : {
          action,
          effect: 'denied',
          scope: 'none',
          explanation: `Only upper-tier managers (Chief/Lead) may stage ${noun} changes for subordinates.`
        }

  const entries: PelagoGovernanceMatrixEntry[] = [
    auth.manageSubordinates
      ? {
          action: 'subordinate.inspect',
          effect: 'direct',
          scope: subScope,
          explanation: `Direct read access to SOUL.md, description, scrubbed private memory, and private skills for ${subScopeLabel}.`
        }
      : {
          action: 'subordinate.inspect',
          effect: 'denied',
          scope: 'none',
          explanation: 'Members cannot inspect peers, superiors, or other bots.'
        },
    stagedSubordinateEntry('subordinate.soul.write', 'SOUL.md'),
    stagedSubordinateEntry('subordinate.description.write', 'roster description'),
    stagedSubordinateEntry('subordinate.private_memory.write', 'private MEMORY.md / memory topics'),
    stagedSubordinateEntry('subordinate.private_skill.write', 'private SKILL.md'),
    auth.manageSubordinates
      ? {
          action: 'bot.configure.flags',
          effect: globalEffect,
          scope: subScope,
          explanation:
            globalEffect === 'approval'
              ? `Pause and shared-inheritance flag changes for ${subScopeLabel} queue for founder approval (Mode C).`
              : `Pause and shared-inheritance flag changes for ${subScopeLabel} apply directly with audit rollback.`
        }
      : {
          action: 'bot.configure.flags',
          effect: 'denied',
          scope: 'none',
          explanation: 'Only upper-tier managers may update subordinate pause or inheritance flags.'
        },
    auth.manageSubordinates
      ? {
          action: 'bot.configure.model',
          effect: policy === 'autonomous' ? 'direct' : 'approval',
          scope: subScope,
          explanation:
            policy === 'autonomous'
              ? `Permanent default model updates for ${subScopeLabel} apply directly in Mode B (autonomous) within department policy.`
              : `Permanent default model updates for ${subScopeLabel} require founder approval.`
        }
      : {
          action: 'bot.configure.model',
          effect: 'denied',
          scope: 'none',
          explanation: 'Only upper-tier managers may change subordinate default models.'
        },
    auth.manageSubordinates
      ? {
          action: 'bot.org.assign',
          effect: globalEffect,
          scope: subScope,
          explanation:
            globalEffect === 'approval'
              ? `Reporting-line updates for ${subScopeLabel} queue for founder approval (Mode C).`
              : auth.role === 'chief'
                ? 'May assign reporting lines and non-chief roles directly with audit rollback.'
                : 'May reassign member reporting lines inside own subtree directly with audit rollback.'
        }
      : {
          action: 'bot.org.assign',
          effect: 'denied',
          scope: 'none',
          explanation: 'Members cannot modify org reporting lines.'
        },
    !auth.manageSubordinates
      ? {
          action: 'bot.create',
          effect: 'denied',
          scope: 'none',
          explanation: 'Members cannot create subordinate bots directly.'
        }
      : auth.allowAutoCreateSubordinates && !auth.requiresOwnerApprovalForGlobalConfig
        ? {
            action: 'bot.create',
            effect: 'direct',
            scope: subScope,
            explanation: 'May create subordinate bots directly in Mode B (autonomous) with audit rollback.'
          }
        : {
            action: 'bot.create',
            effect: 'approval',
            scope: subScope,
            explanation: 'Subordinate bot creation queues for founder approval.'
          },
    auth.manageSharedHub
      ? {
          action: 'department.upsert',
          effect: globalEffect,
          scope: 'global',
          explanation:
            globalEffect === 'approval'
              ? 'Department creation and updates queue for founder approval (Mode C).'
              : 'Department creation and updates apply directly with audit rollback.'
        }
      : {
          action: 'department.upsert',
          effect: 'denied',
          scope: 'none',
          explanation: 'Requires org/shared-hub management authority.'
        },
    auth.manageSharedHub || org.role === 'lead'
      ? {
          action: 'department.memory.set',
          effect: globalEffect,
          scope: auth.manageSharedHub ? 'global' : 'department_head',
          explanation:
            globalEffect === 'approval'
              ? 'Department MEMORY.md edits queue for founder approval (Mode C).'
              : auth.manageSharedHub
                ? 'May update department MEMORY.md directly with audit rollback.'
                : 'May update MEMORY.md directly for departments you head.'
        }
      : {
          action: 'department.memory.set',
          effect: 'denied',
          scope: 'none',
          explanation: 'Only Chief or the department head may edit department MEMORY.md.'
        },
    auth.manageSharedHub
      ? {
          action: 'shared_soul.set',
          effect: globalEffect,
          scope: 'global',
          explanation:
            globalEffect === 'approval'
              ? 'Global shared SOUL.md edits queue for founder approval (Mode C).'
              : 'Global shared SOUL.md edits apply directly with audit rollback.'
        }
      : {
          action: 'shared_soul.set',
          effect: 'denied',
          scope: 'none',
          explanation: 'Requires Shared Hub management authority.'
        },
    auth.manageSharedHub
      ? {
          action: 'shared_defaults.set',
          effect: globalEffect,
          scope: 'global',
          explanation:
            globalEffect === 'approval'
              ? 'Global shared defaults edits queue for founder approval (Mode C).'
              : 'Global shared defaults edits apply directly (privilege policy changes remain founder-only).'
        }
      : {
          action: 'shared_defaults.set',
          effect: 'denied',
          scope: 'none',
          explanation: 'Requires Shared Hub management authority.'
        },
    auth.manageEventRules
      ? {
          action: 'event_rule.upsert',
          effect: globalEffect,
          scope: 'global',
          explanation: auth.requiresOwnerApprovalForShellRules
            ? 'Non-shell event rules follow global mode; shell command routes require founder approval.'
            : 'Event rules (including shell routes) apply directly with audit rollback.'
        }
      : auth.manageScopedEventRules
        ? {
            action: 'event_rule.upsert',
            effect: globalEffect,
            scope: 'subtree',
            explanation:
              globalEffect === 'approval'
                ? 'Scoped non-shell event rules within subtree queue for founder approval (Mode C).'
                : 'Scoped non-shell event rules within self/subtree apply directly; shell routes denied.'
          }
        : {
            action: 'event_rule.upsert',
            effect: 'denied',
            scope: 'none',
            explanation: 'Requires event-rule authority or a delegated manage_own_rules grant.'
          }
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
