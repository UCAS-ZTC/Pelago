// Live ACL resolution, alias lookup, and change notification for Controlled Vault Execution Proxy (P3-2).
import type { PelagoCredentialVaultSummary } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { hasMatterOutsideToolGrant } from '../pelago-org/pelago-matter-request-grants'
import { toVaultSummary } from './pelago-credential-vault-helpers'
import { PelagoCredentialVaultError, type StoredVaultEntry } from './pelago-credential-vault-io'

export type VaultProxyCallerScope = {
  botId: string | null
  /** For the record of who used it. */
  botName?: string
  sessionId?: string
  departmentIds: readonly string[]
  /** True ONLY for direct desktop-owner personal chats (non-bot sessions). */
  isLocalDesktopOwner?: boolean
}

export type VaultProxySecretResolution =
  | {
      ok: true
      entry: PelagoCredentialVaultSummary
      secretValue: string
      secondarySecret: string | null
      loginIdentifier: string
      allEntrySecrets: string[]
    }
  | {
      ok: false
      code: 'unavailable' | 'not_found' | 'unauthorized' | 'proxy_disabled' | 'missing_secret'
      reason: string
      entryId?: string
      entryLabel?: string
    }

const VAULT_CHANGE_LISTENERS = new Set<(reason: string, entryId?: string) => void>()
let vaultRevisionCounter = 1

export function getPelagoVaultRevision(): number {
  return vaultRevisionCounter
}

export function notifyPelagoVaultChanged(reason: string, entryId?: string): void {
  vaultRevisionCounter += 1
  for (const listener of VAULT_CHANGE_LISTENERS) {
    try {
      listener(reason, entryId)
    } catch {
      // Never allow listener failures to break vault persistence.
    }
  }
}

export function subscribePelagoVaultChanges(
  listener: (reason: string, entryId?: string) => void
): () => void {
  VAULT_CHANGE_LISTENERS.add(listener)
  return () => {
    VAULT_CHANGE_LISTENERS.delete(listener)
  }
}

export function findVaultEntryByRef(
  entries: readonly StoredVaultEntry[],
  rawRef: string
): StoredVaultEntry | null {
  const ref = rawRef.trim().toLowerCase()
  if (!ref) {
    return null
  }
  return (
    entries.find((e) => e.id.toLowerCase() === ref) ??
    entries.find((e) => e.alias?.toLowerCase() === ref) ??
    null
  )
}

export function isCallerAuthorizedForVaultEntry(
  entry: Pick<StoredVaultEntry, 'visibility' | 'authorizedDepartmentIds' | 'authorizedBotIds'> & {
    id?: string
    computer?: StoredVaultEntry['computer']
  },
  scope: VaultProxyCallerScope
): boolean {
  if (scope.botId === null) {
    return scope.isLocalDesktopOwner === true
  }
  const hasScopedMatterGrant = (): boolean => {
    if (!scope.sessionId || !entry.id) {
      return false
    }
    const grant = hasMatterOutsideToolGrant({
      actorBotId: scope.botId ?? undefined,
      sessionId: scope.sessionId,
      targetKind: entry.computer ? 'tool_server' : 'tool_vault',
      canonicalTarget: entry.id
    })
    if (!grant) {
      return false
    }
    // Owner-only vault credentials may NEVER be lent by a manager; only direct owner approval applies.
    return entry.visibility !== 'owner_only' || grant.approvedByBotId === null
  }
  if (entry.visibility === 'owner_only') {
    return hasScopedMatterGrant()
  }
  // Also employees who are hired later.
  if (entry.visibility === 'all_bots') {
    return true
  }
  if (entry.visibility === 'bots') {
    return entry.authorizedBotIds.includes(scope.botId) || hasScopedMatterGrant()
  }
  if (entry.visibility === 'departments') {
    if (scope.departmentIds.length > 0) {
      const deptSet = new Set(scope.departmentIds)
      if (entry.authorizedDepartmentIds.some((deptId) => deptSet.has(deptId))) {
        return true
      }
    }
    return hasScopedMatterGrant()
  }
  return false
}

export function resolveVaultEntrySecretForScope(input: {
  entries: readonly StoredVaultEntry[]
  entryRef: string
  scope: VaultProxyCallerScope
  slot?: 'secretValue' | 'secondarySecret' | 'loginIdentifier'
  requireProxyEnabled?: boolean
  /** The tool server that asks; an entry saved for a tool server answers to no other. */
  toolServerId?: string | null
  collectSecrets: (entry: StoredVaultEntry) => string[]
}): VaultProxySecretResolution {
  const entry = findVaultEntryByRef(input.entries, input.entryRef)
  const opaqueDenied = `Credential "${input.entryRef}" is unavailable or not authorized for this employee or department.`
  if (!entry) {
    return { ok: false, code: 'not_found', reason: opaqueDenied }
  }
  if (!isCallerAuthorizedForVaultEntry(entry, input.scope)) {
    return {
      ok: false,
      code: 'unauthorized',
      reason: opaqueDenied,
      entryId: entry.id,
      entryLabel: entry.label
    }
  }
  const isForThisServer =
    entry.toolServer !== undefined && entry.toolServer.serverId === input.toolServerId
  if (entry.toolServer && !isForThisServer) {
    return {
      ok: false,
      code: 'proxy_disabled',
      reason: `The key "${entry.label}" was saved for one tool server only. Use the tools of that server.`,
      entryId: entry.id,
      entryLabel: entry.label
    }
  }
  if (input.requireProxyEnabled && !isForThisServer && !entry.proxy?.enabled) {
    return {
      ok: false,
      code: 'proxy_disabled',
      reason: `Controlled execution proxy is disabled for credential "${entry.label}". Enable it in Shared Brain -> Credential Vault.`,
      entryId: entry.id,
      entryLabel: entry.label
    }
  }
  const scheme = entry.proxy?.authScheme
  const primaryTrimmed = entry.secretValue?.trim() ?? ''
  const secondaryTrimmed = entry.secondarySecret?.trim() ?? ''

  if (!input.slot && input.requireProxyEnabled && scheme === 'dual_header') {
    if (!primaryTrimmed || !secondaryTrimmed) {
      return {
        ok: false,
        code: 'missing_secret',
        reason: `Credential "${entry.label}" requires both primary and secondary secret fields for dual-header injection.`,
        entryId: entry.id,
        entryLabel: entry.label
      }
    }
    return {
      ok: true,
      entry: toVaultSummary(entry),
      secretValue: primaryTrimmed,
      secondarySecret: secondaryTrimmed,
      loginIdentifier: entry.loginIdentifier,
      allEntrySecrets: input.collectSecrets(entry)
    }
  }
  if (!input.slot && input.requireProxyEnabled && scheme === 'oauth2_refresh_token') {
    if (!secondaryTrimmed) {
      return {
        ok: false,
        code: 'missing_secret',
        reason: `Credential "${entry.label}" requires a Refresh Token in the secondary secret field for OAuth2 refresh-token mode.`,
        entryId: entry.id,
        entryLabel: entry.label
      }
    }
    return {
      ok: true,
      entry: toVaultSummary(entry),
      secretValue: primaryTrimmed,
      secondarySecret: secondaryTrimmed,
      loginIdentifier: entry.loginIdentifier,
      allEntrySecrets: input.collectSecrets(entry)
    }
  }

  const effectiveSlot = input.slot ?? entry.proxy?.secretSlot ?? 'secretValue'
  const rawVal =
    effectiveSlot === 'loginIdentifier'
      ? entry.loginIdentifier
      : effectiveSlot === 'secondarySecret'
        ? entry.secondarySecret
        : entry.secretValue
  // A server compares a password letter by letter, blanks at the ends too.
  const value = (entry.computer ? rawVal : rawVal?.trim()) ?? ''
  if (!value) {
    return {
      ok: false,
      code: 'missing_secret',
      reason: `Credential "${entry.label}" has no value configured for slot "${effectiveSlot}".`,
      entryId: entry.id,
      entryLabel: entry.label
    }
  }
  return {
    ok: true,
    entry: toVaultSummary(entry),
    secretValue: value,
    secondarySecret: (entry.computer ? entry.secondarySecret : secondaryTrimmed) || null,
    loginIdentifier: entry.loginIdentifier,
    allEntrySecrets: input.collectSecrets(entry)
  }
}

export function assertUniqueVaultAlias(
  entries: readonly StoredVaultEntry[],
  alias: string | null | undefined,
  ignoreId?: string
): void {
  const norm = alias?.trim().toLowerCase()
  if (!norm) {
    return
  }
  const conflict = entries.find(
    (e) =>
      e.id !== ignoreId &&
      (e.alias?.toLowerCase() === norm || e.id.toLowerCase() === norm)
  )
  if (conflict) {
    throw new PelagoCredentialVaultError(
      'validation',
      `Vault alias "${norm}" is already used by "${conflict.label}".`
    )
  }
}
