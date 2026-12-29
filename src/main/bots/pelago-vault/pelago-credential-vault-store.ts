// OS-encrypted, fail-closed local Credential Vault stored outside bots/ with atomic writes, proxy resolver & audit log.
import { dirname, join, resolve } from 'node:path'
import type { SecretSealing } from '../../../shared/secure-storage/secret-store'
import type {
  PelagoCredentialVaultAuditEntry,
  PelagoCredentialVaultBotMeta,
  PelagoCredentialVaultSecretFields,
  PelagoCredentialVaultSummary
} from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { inCredentialFileOrder } from '../../credentials/credential-file-io'
import { botsRootFolder } from '../bot-home'
import { rememberHostKey, type VaultHostKeyRequest } from './pelago-credential-vault-computer'
import {
  projectBotVaultMeta,
  pruneAclInVaultPayload,
  pushVaultAudit,
  takeRotatedRefreshToken,
  toVaultSummary,
  VAULT_MAX_AUDITS
} from './pelago-credential-vault-helpers'
import {
  checkStrongVaultSealing,
  collectEntrySecretValues,
  emptyVaultPayload,
  PelagoCredentialVaultError,
  readEncryptedVaultPayload,
  writeEncryptedVaultPayload,
  type VaultEnvelopePayload,
  type VaultUpsertInput
} from './pelago-credential-vault-io'
import {
  allowCallForGood,
  type VaultStandingCallRequest
} from './pelago-credential-vault-owner-words'
import {
  isCallerAuthorizedForVaultEntry,
  notifyPelagoVaultChanged,
  resolveVaultEntrySecretForScope,
  type VaultProxyCallerScope,
  type VaultProxySecretResolution
} from './pelago-credential-vault-proxy-resolver'
import { upsertVaultEntryIn, type KeptSecretsForEntry } from './pelago-credential-vault-upsert'
import {
  dropKeptSecretsIn,
  keepSecretsIn,
  keptSecretIn,
  keptSecretValues,
  pruneKeptSecrets,
  type KeptSecretMeta
} from './pelago-kept-secrets'

export { PelagoCredentialVaultError } from './pelago-credential-vault-io'
export {
  getPelagoVaultRevision,
  subscribePelagoVaultChanges,
  type VaultProxyCallerScope,
  type VaultProxySecretResolution
} from './pelago-credential-vault-proxy-resolver'

const VAULT_FILENAME = 'pelago-credential-vault.enc'

export const defaultPelagoCredentialVaultPath = (): string =>
  join(dirname(botsRootFolder()), VAULT_FILENAME)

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

export function createPelagoCredentialVaultStore(
  rawPath: string = defaultPelagoCredentialVaultPath()
): PelagoCredentialVaultStore {
  const vaultPath = resolve(rawPath)
  const bakPath = `${vaultPath}.bak`
  const readPayload = () => readEncryptedVaultPayload(vaultPath, bakPath)
  const writePayload = (
    payload: VaultEnvelopePayload,
    priorRaw: Buffer | null,
    options?: { purgePriorBackup?: boolean }
  ) => writeEncryptedVaultPayload(vaultPath, bakPath, payload, priorRaw, options)

  const openForChange = async () => {
    const sealing = checkStrongVaultSealing()
    if (!sealing.available) {
      throw new PelagoCredentialVaultError('encryption_unavailable', sealing.reason ?? 'OS encryption is unavailable. Refusing to save credentials unencrypted.')
    }
    return readPayload()
  }

  function pruneAcl(kind: 'department' | 'bot', targetId: string): Promise<number> {
    return inCredentialFileOrder(vaultPath, async () => {
      if (!checkStrongVaultSealing().available) {
        return 0
      }
      const { payload, raw } = await readPayload().catch(() => ({ payload: emptyVaultPayload(), raw: null }))
      if (!raw) {
        return 0
      }
      const touchedEntryIds = pruneAclInVaultPayload(payload, kind, targetId)
      if (touchedEntryIds.length > 0) {
        await writePayload(payload, raw)
        for (const entryId of touchedEntryIds) {
          notifyPelagoVaultChanged(`prune_${kind}`, entryId)
        }
      }
      return touchedEntryIds.length
    })
  }

  return {
    listEntries: () =>
      inCredentialFileOrder(vaultPath, async () => {
        const sealing = checkStrongVaultSealing()
        if (!sealing.available) { return { available: false, protection: sealing.protection, reason: sealing.reason, entries: [] } }
        const { payload } = await readPayload()
        return { available: true, protection: sealing.protection, entries: payload.entries.map(toVaultSummary) }
      }),

    upsertEntry: (input, kept) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload, raw } = await openForChange()
        const saved = upsertVaultEntryIn(payload, input, kept ?? {}, Date.now())
        await writePayload(payload, raw, { purgePriorBackup: saved.isSecretChanged })
        notifyPelagoVaultChanged(saved.change, saved.entry.id)
        return toVaultSummary(saved.entry)
      }),

    keepSecrets: (input) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload, raw } = await openForChange()
        const refs = keepSecretsIn(payload, input, Date.now())
        await writePayload(payload, raw)
        return refs
      }),

    dropKeptSecrets: (refs) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload, raw } = await openForChange()
        const dropped = dropKeptSecretsIn(payload, refs)
        if (dropped > 0) { await writePayload(payload, raw, { purgePriorBackup: true }) }
        return dropped
      }),

    keptSecretMeta: (ref) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { kind, hosts } = keptSecretIn((await openForChange()).payload, ref, Date.now())
        return { ref, kind, hosts: [...hosts] }
      }),

    allowCallForGood: (request) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload, raw } = await readPayload()
        const entry = payload.entries.find((e) => e.id === request.entryId)
        if (allowCallForGood(entry, request) && entry) {
          pushVaultAudit(payload, 'acl_changed', entry.id, entry.label, `standing_add=${request.call.method} ${request.call.address}`)
          await writePayload(payload, raw)
        }
      }),

    rememberHostKey: (request) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload, raw } = await readPayload()
        const entry = payload.entries.find((e) => e.id === request.entryId)
        const outcome = rememberHostKey(entry, request)
        if (outcome === 'stored' && entry) {
          pushVaultAudit(payload, 'proxy_tested', entry.id, entry.label, `host_key=${request.hostKey}`)
          await writePayload(payload, raw)
        }
        return outcome !== 'other'
      }),

    deleteEntry: (id) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload, raw } = await readPayload()
        const idx = payload.entries.findIndex((e) => e.id === id)
        if (idx === -1) { return false }
        const [removed] = payload.entries.splice(idx, 1)
        pushVaultAudit(payload, 'deleted', removed.id, removed.label)
        await writePayload(payload, raw, { purgePriorBackup: true })
        notifyPelagoVaultChanged('deleted', removed.id)
        return true
      }),

    revealSecret: (id) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload, raw } = await readPayload()
        const entry = payload.entries.find((e) => e.id === id)
        if (!entry) { throw new PelagoCredentialVaultError('not_found', `Vault entry not found: ${id}`) }
        pushVaultAudit(payload, 'revealed', entry.id, entry.label)
        await writePayload(payload, raw)
        return { secretValue: entry.secretValue, secondarySecret: entry.secondarySecret, recoveryNotes: entry.recoveryNotes }
      }),

    readSecretField: (id, field) =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload, raw } = await readPayload()
        const entry = payload.entries.find((e) => e.id === id)
        if (!entry) { throw new PelagoCredentialVaultError('not_found', `Vault entry not found: ${id}`) }
        const value = entry[field]
        if (!value) { return null }
        pushVaultAudit(payload, 'copied', entry.id, entry.label, `field=${field}`)
        await writePayload(payload, raw)
        return { value, label: entry.label }
      }),

    listAudit: (limit = 50) =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!checkStrongVaultSealing().available) { return [] }
        const { payload } = await readPayload()
        return payload.audits.slice(0, Math.min(VAULT_MAX_AUDITS, Math.max(1, limit)))
      }),

    listAuthorizedMetadataForBot: (botId, departmentIds, options) =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!checkStrongVaultSealing().available) { return [] }
        const { payload } = await readPayload().catch(() => ({ payload: emptyVaultPayload(), raw: null }))
        const deptList = Array.isArray(departmentIds)
          ? departmentIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
          : typeof departmentIds === 'string' && departmentIds.length > 0 ? [departmentIds] : []
        const matched = payload.entries.filter((entry) => isCallerAuthorizedForVaultEntry(entry, { botId, departmentIds: deptList }))
        const limit = options?.maxItems ?? 20
        return (limit > 0 ? matched.slice(0, limit) : matched).map(projectBotVaultMeta)
      }),

    listAuthorizedMetadataForScope: (scope) =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!checkStrongVaultSealing().available) { return [] }
        const { payload } = await readPayload().catch(() => ({ payload: emptyVaultPayload(), raw: null }))
        return payload.entries.filter((entry) => isCallerAuthorizedForVaultEntry(entry, scope)).map(projectBotVaultMeta)
      }),

    resolveAuthorizedSecretForProxy: (input) =>
      inCredentialFileOrder(vaultPath, async () => {
        const sealing = checkStrongVaultSealing()
        if (!sealing.available) {
          return { ok: false, code: 'unavailable', reason: sealing.reason ?? 'OS keychain encryption is unavailable; vault proxy is locked.' }
        }
        const { payload } = await readPayload().catch(() => ({ payload: emptyVaultPayload(), raw: null }))
        return resolveVaultEntrySecretForScope({
          entries: payload.entries, entryRef: input.entryRef, scope: input.scope,
          slot: input.slot, requireProxyEnabled: input.requireProxyEnabled, toolServerId: input.toolServerId,
          collectSecrets: (entry) => collectEntrySecretValues(entry, 4)
        })
      }),

    recordProxyAudit: (action, entryId, entryLabel, detail) =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!checkStrongVaultSealing().available) { return }
        const { payload, raw } = await readPayload().catch(() => ({ payload: emptyVaultPayload(), raw: null }))
        if (!raw && payload.entries.length === 0) { return }
        pushVaultAudit(payload, action, entryId, entryLabel, detail)
        await writePayload(payload, raw)
      }),

    readEntryForOwnerConnectivityTest: (id) =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!checkStrongVaultSealing().available) { return null }
        const { payload } = await readPayload()
        const entry = payload.entries.find((e) => e.id === id)
        if (!entry) { return null }
        return { entry: toVaultSummary(entry), secretValue: entry.secretValue, secondarySecret: entry.secondarySecret, allEntrySecrets: collectEntrySecretValues(entry, 4) }
      }),

    persistRotatedRefreshToken: (entryId, expectedUpdatedAt, rotatedRefreshToken, expectedPreviousRefreshToken) =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!rotatedRefreshToken.trim() || !checkStrongVaultSealing().available) { return false }
        const { payload, raw } = await readPayload().catch(() => ({ payload: emptyVaultPayload(), raw: null }))
        const entry = payload.entries.find((e) => e.id === entryId)
        if (!entry || !takeRotatedRefreshToken(entry, { expectedUpdatedAt, rotatedRefreshToken, expectedPreviousRefreshToken })) { return false }
        pushVaultAudit(payload, 'proxy_used', entry.id, entry.label, 'oauth2_refresh_token_rotated')
        await writePayload(payload, raw, { purgePriorBackup: true })
        return true
      }),

    listAllSecretValues: () =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!checkStrongVaultSealing().available) { return [] }
        const { payload, raw } = await readPayload().catch(() => ({ payload: emptyVaultPayload(), raw: null }))
        // Asked before every turn, so what is too old also goes when nobody saves anything.
        if (pruneKeptSecrets(payload, Date.now())) { await writePayload(payload, raw, { purgePriorBackup: true }).catch(() => undefined) }
        const secrets = new Set(keptSecretValues(payload).filter((value) => value.length >= 6))
        for (const entry of payload.entries) {
          for (const val of collectEntrySecretValues(entry)) { secrets.add(val) }
        }
        return [...secrets]
      }),

    pruneDeletedDepartmentAcl: (deptId) => pruneAcl('department', deptId),
    pruneDeletedBotAcl: (botId) => pruneAcl('bot', botId)
  }
}

let hostVaultStore: PelagoCredentialVaultStore | null = null

export function getHostPelagoCredentialVaultStore(): PelagoCredentialVaultStore {
  hostVaultStore ??= createPelagoCredentialVaultStore()
  return hostVaultStore
}

export async function collectAllPelagoCredentialVaultSecrets(): Promise<string[]> {
  try {
    return await getHostPelagoCredentialVaultStore().listAllSecretValues()
  } catch {
    return []
  }
}

export async function listAuthorizedVaultMetadataForBot(
  botId: string,
  departmentIds: string | readonly string[] | null
): Promise<PelagoCredentialVaultBotMeta[]> {
  try {
    return await getHostPelagoCredentialVaultStore().listAuthorizedMetadataForBot(botId, departmentIds)
  } catch {
    return []
  }
}
