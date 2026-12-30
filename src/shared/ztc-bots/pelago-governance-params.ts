// Zod RPC parameter schemas for Pelago Bot Governance & Org endpoints.
import * as z from 'zod'
import { BotLaunchSchema } from '../bots/bot-launch'
import { BOT_AGENTS } from '../bots/bot-record-schemas'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PelagoBotAuthorityInputSchema, PELAGO_ORG_ROLES } from './pelago-org-schema'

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
    description: z.string().trim().max(240).nullable().optional(),
    expectedBaseSha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
    dryRun: z.boolean().optional(),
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
    note: z.string().max(400).optional(),
    /** `matter` also approves later requests of the same kind for this matter, `address` every later call of this
     *  address of the saved service, `for_good` this kind of work or tool operation from now on; absent means this one only. */
    scope: z.enum(['once', 'matter', 'address', 'for_good']).optional(),
    /** On a sheet of memory notes: the notes to write, counted from 0; absent means all of them. */
    keep: z.array(z.number().int().min(0).max(19)).min(1).max(20).optional(),
    /** Optional ScreenAskID anti-race content hash; mismatch rejects with 409 conflict. */
    expectedScreenAskId: z.string().trim().min(1).max(64).optional()
  })
)

export const PelagoAuditRollbackPreviewParams = lazyZodSchema(() =>
  z.strictObject({
    auditId: z.string().min(1)
  })
)

export const PelagoAuditRollbackParams = lazyZodSchema(() =>
  z.strictObject({
    auditId: z.string().min(1),
    conflictStrategy: z.enum(['abort', 'backup_and_restore']).optional(),
    /** TOCTOU pin returned by `bots.org.audit.rollbackPreview` when using `backup_and_restore`. */
    expectedLiveSha256: z.string().nullable().optional()
  })
)
