// What the vault can do for the host. Employees never hold it.
import type { SecretSealing } from '../../../shared/secure-storage/secret-store'
import type { PelagoComputerUse } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoVaultStandingCall } from '../../../shared/ztc-bots/pelago-credential-vault-calls'
import type {
  PelagoCredentialVaultAuditEntry,
  PelagoCredentialVaultBotMeta,
  PelagoCredentialVaultSecretFields,
  PelagoCredentialVaultSummary
} from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { VaultHostKeyRequest } from './pelago-credential-vault-computer'
import type { VaultUpsertInput } from './pelago-credential-vault-io'
import type { VaultStandingCallRequest } from './pelago-credential-vault-owner-words'
import type { VaultProxyCallerScope, VaultProxySecretResolution } from './pelago-credential-vault-proxy-resolver'
import type { KeptSecretsForEntry } from './pelago-credential-vault-upsert'
import type { keepSecretsIn, KeptSecretMeta } from './pelago-kept-secrets'

export type PelagoCredentialVaultStore = {
  listEntries: () => Promise<{ available: boolean; protection: SecretSealing | null; reason?: string; entries: PelagoCredentialVaultSummary[] }>
  /** `kept`: codes whose passwords the entry takes over; they are gone afterwards. */
  upsertEntry: (input: VaultUpsertInput, kept?: KeptSecretsForEntry) => Promise<PelagoCredentialVaultSummary>
  keepSecrets: (input: Parameters<typeof keepSecretsIn>[1]) => Promise<string[]>
  dropKeptSecrets: (refs: readonly string[]) => Promise<number>
  /** Throws when nothing is kept under the code. */
  keptSecretMeta: (ref: string) => Promise<KeptSecretMeta>
  /** Remembers a call the owner allowed for good. */
  allowCallForGood: (request: VaultStandingCallRequest) => Promise<void>
  /** Removes matching standing calls from a saved service so they ask again immediately. */
  revokeStandingCall?: (
    entryId: string,
    matches: (call: PelagoVaultStandingCall) => boolean
  ) => Promise<boolean>
  /** Changes a saved server's `use` mode ('free' | 'ask') immediately. */
  setComputerUse?: (entryId: string, use: PelagoComputerUse) => Promise<boolean>
  /** Keeps the key a server showed at its first sign-in; false when the server was changed meanwhile. */
  rememberHostKey: (request: VaultHostKeyRequest) => Promise<boolean>
  deleteEntry: (id: string) => Promise<boolean>
  revealSecret: (id: string) => Promise<PelagoCredentialVaultSecretFields>
  readSecretField: (id: string, field: keyof PelagoCredentialVaultSecretFields) => Promise<{ value: string; label: string } | null>
  listAudit: (limit?: number) => Promise<PelagoCredentialVaultAuditEntry[]>
  listAuthorizedMetadataForBot: (botId: string, departmentIds: string | readonly string[] | null, options?: { maxItems?: number }) => Promise<PelagoCredentialVaultBotMeta[]>
  listAuthorizedMetadataForScope: (scope: VaultProxyCallerScope) => Promise<PelagoCredentialVaultBotMeta[]>
  resolveAuthorizedSecretForProxy: (input: { entryRef: string; scope: VaultProxyCallerScope; slot?: 'secretValue' | 'secondarySecret' | 'loginIdentifier'; requireProxyEnabled?: boolean; toolServerId?: string | null }) => Promise<VaultProxySecretResolution>
  recordProxyAudit: (action: 'proxy_used' | 'proxy_denied' | 'proxy_tested' | 'mcp_injected', entryId: string, entryLabel: string, detail: string | null) => Promise<void>
  readEntryForOwnerConnectivityTest: (id: string) => Promise<{
    entry: PelagoCredentialVaultSummary
    secretValue: string | null
    secondarySecret: string | null
    allEntrySecrets: string[]
  } | null>
  persistRotatedRefreshToken?: (
    entryId: string,
    expectedUpdatedAt: number,
    rotatedRefreshToken: string,
    expectedPreviousRefreshToken?: string | null
  ) => Promise<boolean>
  listAllSecretValues: () => Promise<string[]>
  pruneDeletedDepartmentAcl: (deptId: string) => Promise<number>
  pruneDeletedBotAcl: (botId: string) => Promise<number>
}
