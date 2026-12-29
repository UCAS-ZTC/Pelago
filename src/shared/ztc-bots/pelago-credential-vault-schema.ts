// Schemas & RPC contracts for Pelago Shared Brain Local Encrypted Credential Vault (metadata-only to bots).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PelagoComputerSchema, type PelagoComputer } from './pelago-company-tool'
import { PelagoDepartmentIdSchema } from './pelago-department-schema'
import {
  PELAGO_VAULT_CATEGORIES,
  PELAGO_VAULT_VISIBILITIES,
  type PelagoVaultCategory,
  type PelagoVaultVisibility
} from './pelago-credential-vault-guard'
import {
  PELAGO_VAULT_MAX_STANDING_CALLS,
  PelagoVaultStandingCallSchema,
  type PelagoVaultStandingCall
} from './pelago-credential-vault-calls'
import {
  PelagoVaultAliasSchema,
  PelagoVaultProxyConfigSchema,
  type PelagoVaultProxyConfig
} from './pelago-credential-vault-proxy'

export {
  PELAGO_VAULT_CATEGORIES,
  PELAGO_VAULT_VISIBILITIES,
  type PelagoVaultCategory,
  type PelagoVaultVisibility
} from './pelago-credential-vault-guard'
export * from './pelago-credential-vault-proxy'

const CONTROL_CHAR_INLINE = /[\p{Cc}]/u
const CONTROL_CHAR_IN_TEXT = /[^\P{Cc}\n\r\t]/u
export const PELAGO_VAULT_MAX_HOW_TO_USE = 1000
/** A private key is longer than any password. */
export const PELAGO_VAULT_MAX_SECRET = 16_384
const VAULT_ENTRY_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/

export const PelagoVaultEntryIdSchema = lazyZodSchema(() =>
  z.string().trim().regex(VAULT_ENTRY_ID_PATTERN, 'Invalid vault entry id.')
)

const SafeInlineText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !CONTROL_CHAR_INLINE.test(v), 'Control characters are not allowed.')

const SafeUrlSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .max(512)
    .refine((v) => {
      if (!v) {
        return true
      }
      if (CONTROL_CHAR_INLINE.test(v)) {
        return false
      }
      try {
        const parsed = new URL(v)
        if (parsed.username || parsed.password) {
          return false
        }
        return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      } catch {
        return false
      }
    }, 'URL must start with http:// or https:// without embedded credentials.')
)

/** A key saved for one tool server (MCP): it goes to that server's host or into its process, and nowhere else. */
export type PelagoVaultToolServer = {
  /** The server's id in this computer's list. */
  serverId: string
  /** Host and port of its address; null for a server started by a command. */
  host: string | null
}

export type PelagoCredentialVaultSummary = {
  id: string
  alias?: string | null
  label: string
  category: PelagoVaultCategory
  serviceName: string
  loginIdentifier: string
  url: string | null
  /** For the owner alone; `howToUse` is what employees read. */
  notesNonSecret: string | null
  howToUse?: string | null
  tags: string[]
  visibility: PelagoVaultVisibility
  authorizedDepartmentIds: string[]
  authorizedBotIds: string[]
  proxy?: PelagoVaultProxyConfig | null
  /** Calls the owner allowed for good; they run without a question. */
  standingCalls?: PelagoVaultStandingCall[]
  toolServer?: PelagoVaultToolServer
  /** A server employees work on over SSH; the secret is its password or private key, the second the key's passphrase. */
  computer?: PelagoComputer | null
  hasSecret: boolean
  hasSecondarySecret: boolean
  hasRecoveryNotes: boolean
  createdAt: number
  updatedAt: number
}

export type PelagoCredentialVaultSecretFields = {
  secretValue: string | null
  secondarySecret: string | null
  recoveryNotes: string | null
}

export type PelagoCredentialVaultBotMeta = {
  id: string
  alias?: string | null
  label: string
  category: PelagoVaultCategory
  serviceName: string
  loginIdentifier: string
  url: string | null
  /** The key of a tool server, which only that server's own tools use. */
  isToolServerKey?: true
  howToUse?: string
  proxy?: PelagoVaultProxyConfig | null
  standingCalls?: PelagoVaultStandingCall[]
  computer?: PelagoComputer | null
}

export type PelagoCredentialVaultAuditAction =
  | 'created'
  | 'updated'
  | 'deleted'
  | 'revealed'
  | 'copied'
  | 'acl_changed'
  | 'proxy_used'
  | 'proxy_denied'
  | 'proxy_tested'
  | 'mcp_injected'

export type PelagoCredentialVaultAuditEntry = {
  id: string
  timestamp: number
  action: PelagoCredentialVaultAuditAction
  entryId: string
  entryLabel: string
  detail: string | null
}

export const PelagoVaultListParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoVaultUpsertParams = lazyZodSchema(() =>
  z.strictObject({
    id: PelagoVaultEntryIdSchema.optional(),
    alias: PelagoVaultAliasSchema.nullable().optional(),
    label: SafeInlineText(80).refine((v) => v.length >= 1, 'Label is required.'),
    category: z.enum(PELAGO_VAULT_CATEGORIES),
    serviceName: SafeInlineText(80).refine((v) => v.length >= 1, 'Service name is required.'),
    /** An API key has no account. */
    loginIdentifier: SafeInlineText(160).optional(),
    url: SafeUrlSchema.nullable().optional(),
    notesNonSecret: z.string().trim().max(1000).nullable().optional(),
    howToUse: z
      .string()
      .trim()
      .max(PELAGO_VAULT_MAX_HOW_TO_USE)
      .refine((v) => !CONTROL_CHAR_IN_TEXT.test(v), 'Control characters are not allowed.')
      .nullable()
      .optional(),
    tags: z.array(SafeInlineText(32)).max(12).optional(),
    visibility: z.enum(PELAGO_VAULT_VISIBILITIES).optional(),
    authorizedDepartmentIds: z.array(PelagoDepartmentIdSchema).max(50).optional(),
    authorizedBotIds: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
    proxy: PelagoVaultProxyConfigSchema.nullable().optional(),
    standingCalls: z.array(PelagoVaultStandingCallSchema).max(PELAGO_VAULT_MAX_STANDING_CALLS).optional(),
    /** Another address, account or way to sign in needs `secretValue` again. `hostKey` is only taken at a sign-in:
     *  null here forgets the known one, so the next server that answers is trusted; any other value changes nothing. */
    computer: PelagoComputerSchema.nullable().optional(),
    /** When undefined on edit, existing encrypted secret is preserved; null clears it; string replaces it. */
    secretValue: z.string().max(PELAGO_VAULT_MAX_SECRET).nullable().optional(),
    secondarySecret: z.string().max(4096).nullable().optional(),
    recoveryNotes: z.string().max(4096).nullable().optional()
  })
)

export const PelagoVaultDeleteParams = lazyZodSchema(() =>
  z.strictObject({
    id: PelagoVaultEntryIdSchema
  })
)

export const PelagoVaultRevealParams = lazyZodSchema(() =>
  z.strictObject({
    id: PelagoVaultEntryIdSchema
  })
)

export const PelagoVaultCopyParams = lazyZodSchema(() =>
  z.strictObject({
    id: PelagoVaultEntryIdSchema,
    field: z.enum(['secretValue', 'secondarySecret', 'recoveryNotes'])
  })
)

export const PelagoVaultAuditParams = lazyZodSchema(() =>
  z.strictObject({
    limit: z.number().int().min(1).max(200).optional()
  })
)

export const PelagoVaultTestConnectivityParams = lazyZodSchema(() =>
  z.strictObject({
    entryId: PelagoVaultEntryIdSchema.optional(),
    testUrl: SafeUrlSchema.optional(),
    method: z.enum(['GET', 'HEAD', 'POST']).optional(),
    headers: z
      .record(z.string().trim().min(1).max(64), z.string().max(1024))
      .refine((r) => Object.keys(r).length <= 24, 'At most 24 headers allowed.')
      .optional(),
    body: z.string().max(16_384).optional(),
    loginIdentifier: SafeInlineText(160).optional(),
    proxy: PelagoVaultProxyConfigSchema,
    secretValue: z.string().max(4096).nullable().optional(),
    secondarySecret: z.string().max(4096).nullable().optional()
  })
)

export type PelagoVaultTestConnectivityInput = z.infer<typeof PelagoVaultTestConnectivityParams>

export type PelagoVaultTestConnectivityResult = {
  ok: boolean
  status: number | null
  latencyMs: number
  tokenExchangeOk?: boolean
  tokenExpiresInSec?: number | null
  contentType?: string | null
  redirectCount?: number
  snippet?: string | null
  error?: string | null
}

export type PelagoVaultUpsertInput = z.infer<typeof PelagoVaultUpsertParams>
