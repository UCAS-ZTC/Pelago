// Shared contracts for Pelago Bot Governance (audit trail, approval proposals, and org RPC params).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { BotLaunchSchema } from '../bots/bot-launch'
import { BOT_AGENTS } from '../bots/bot-record-schemas'
import { PelagoBotAuthorityInputSchema, PELAGO_ORG_ROLES } from './pelago-org-schema'

export const PELAGO_GOVERNANCE_ACTIONS = [
  'shared_soul.set',
  'shared_defaults.set',
  'shared_memory.edit',
  'shared_memory.undo',
  'event_rule.upsert',
  'event_rule.toggle',
  'event_rule.delete',
  'bot.org.assign',
  'bot.configure',
  'bot.create',
  'department.upsert',
  'department.delete',
  'department.assign',
  'department.memory.set',
  'group_meta.set',
  'pipeline.upsert',
  'pipeline.toggle',
  'pipeline.delete',
  'pipeline.gate_approval'
] as const
export type PelagoGovernanceAction = (typeof PELAGO_GOVERNANCE_ACTIONS)[number]

export type PelagoGovernanceAuditRecord = {
  auditId: string
  actorKind: 'owner' | 'bot'
  actorBotId: string | null
  actorBotName: string | null
  authorizedByBotId: string | null
  delegationId: string | null
  action: PelagoGovernanceAction
  targetId: string
  summary: string
  reason: string | null
  beforeJson: string | null
  afterJson: string | null
  rolledBackAt: number | null
  createdAt: number
}

export const PELAGO_PROPOSAL_STATUSES = ['pending', 'approved', 'rejected'] as const
export type PelagoProposalStatus = (typeof PELAGO_PROPOSAL_STATUSES)[number]

export type PelagoGovernanceProposalRecord = {
  proposalId: string
  actorBotId: string
  actorBotName: string
  authorizedByBotId: string | null
  delegationId: string | null
  action: PelagoGovernanceAction
  targetId: string
  summary: string
  reason: string | null
  payloadJson: string
  status: PelagoProposalStatus
  decisionNote: string | null
  createdAt: number
  decidedAt: number | null
}

/** Optional caller proof attached by CLI when a bot invokes a governance-gated RPC. */
export function pelagoBotCallerFields() {
  return {
    callerSessionId: z.string().min(1).optional(),
    botToken: z.string().min(1).optional(),
    reason: z.string().max(400).optional()
  }
}

export const PelagoOrgStateParams = lazyZodSchema(() =>
  z.strictObject({
    auditLimit: z.number().int().min(1).max(200).optional(),
    delegationLimit: z.number().int().min(1).max(200).optional(),
    includeSettledDelegations: z.boolean().optional()
  })
)

export const PelagoOrgAssignParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    role: z.enum(PELAGO_ORG_ROLES).optional(),
    title: z.string().trim().max(48).nullable().optional(),
    level: z.string().trim().max(16).nullable().optional(),
    department: z.string().trim().max(48).nullable().optional(),
    departmentId: z.string().trim().min(1).max(48).nullable().optional(),
    managerBotId: z.string().min(1).nullable().optional(),
    authority: PelagoBotAuthorityInputSchema.nullable().optional(),
    /** When promoting a new chief in single-chief mode, demote existing chief to lead (default true). */
    demoteExistingChief: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoConfigureBotParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    agent: z.enum(BOT_AGENTS).optional(),
    launch: BotLaunchSchema.nullable().optional(),
    soulText: z.string().max(120_000).optional(),
    appendSoul: z.string().max(40_000).optional(),
    inheritSharedSoul: z.boolean().optional(),
    inheritSharedMemory: z.boolean().optional(),
    inheritSharedSkills: z.boolean().optional(),
    paused: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoProposalDecideParams = lazyZodSchema(() =>
  z.strictObject({
    proposalId: z.string().min(1),
    decision: z.enum(['approved', 'rejected']),
    note: z.string().max(400).optional()
  })
)

export const PelagoAuditRollbackParams = lazyZodSchema(() =>
  z.strictObject({
    auditId: z.string().min(1)
  })
)
