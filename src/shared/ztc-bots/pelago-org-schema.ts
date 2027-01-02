// Pelago hierarchical multi-bot organization and governance schemas.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PELAGO_ORG_ROLES = ['chief', 'lead', 'member'] as const
export type PelagoOrgRole = (typeof PELAGO_ORG_ROLES)[number]

/**
 * Configurable high-risk governance boundary for privileged bots (e.g. Chief of Staff):
 * - `balanced` (Mode A, default): normal shared-hub, non-shell event rules, and subordinate config
 *   apply immediately with audit rollback; shell `run_command` rules & auto-creating bots stay gated.
 * - `autonomous` (Mode B): Chief may also create shell rules & subordinates directly (still owner-provenance gated & audited).
 * - `approval` (Mode C): global shared-hub / event-rule / create changes queue as pending proposals for Owner approval.
 */
export const PELAGO_GOVERNANCE_POLICIES = ['balanced', 'autonomous', 'approval'] as const
export type PelagoGovernancePolicy = (typeof PELAGO_GOVERNANCE_POLICIES)[number]

export const PELAGO_MAX_ORG_DEPTH = 5
export const PELAGO_MAX_DELEGATION_DEPTH = 4
export const PELAGO_DEFAULT_MAX_REVISIONS = 3
export const PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES = 5
export const PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES = 240
export const PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES = 30

export const PELAGO_DELEGATION_GRANT_SCOPES = [
  'manage_own_rules',
  'manage_own_soul',
  'manage_shared_hub'
] as const
export type PelagoDelegationGrantScope = (typeof PELAGO_DELEGATION_GRANT_SCOPES)[number]

export const PelagoBotAuthoritySchema = lazyZodSchema(() =>
  z.object({
    manageSharedHub: z.boolean().optional().catch(undefined),
    manageEventRules: z.boolean().optional().catch(undefined),
    manageSubordinates: z.boolean().optional().catch(undefined),
    allowShellEventRules: z.boolean().optional().catch(undefined),
    allowAutoCreateSubordinates: z.boolean().optional().catch(undefined),
    contactOwner: z.boolean().optional().catch(undefined)
  })
)

/** Strict RPC input variant (rejects malformed authority flags instead of silently dropping them). */
export const PelagoBotAuthorityInputSchema = lazyZodSchema(() =>
  z.strictObject({
    manageSharedHub: z.boolean().optional(),
    manageEventRules: z.boolean().optional(),
    manageSubordinates: z.boolean().optional(),
    allowShellEventRules: z.boolean().optional(),
    allowAutoCreateSubordinates: z.boolean().optional(),
    contactOwner: z.boolean().optional()
  })
)

export type PelagoBotAuthority = z.infer<typeof PelagoBotAuthoritySchema>

export const PelagoBotOrgSchema = lazyZodSchema(() =>
  z.object({
    role: z.enum(PELAGO_ORG_ROLES).optional().catch('member'),
    title: z.string().trim().max(48).optional().catch(undefined),
    level: z.string().trim().max(16).optional().catch(undefined),
    department: z.string().trim().max(48).optional().catch(undefined),
    departmentId: z.string().trim().min(1).max(48).nullable().optional().catch(null),
    managerBotId: z.string().min(1).nullable().optional().catch(null),
    authority: PelagoBotAuthoritySchema.optional().catch(undefined)
  })
)

export type PelagoBotOrg = z.infer<typeof PelagoBotOrgSchema>
