// Summary, audit-log, and ACL pruning helpers for Pelago Credential Vault.
import { randomUUID } from 'node:crypto'
import type {
  PelagoCredentialVaultAuditAction,
  PelagoCredentialVaultBotMeta,
  PelagoCredentialVaultSummary
} from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { collectEntrySecretValues, type StoredVaultEntry, type VaultEnvelopePayload } from './pelago-credential-vault-io'

export const VAULT_MAX_AUDITS = 200

export function sanitizeVaultUrlForBot(rawUrl: string | null): string | null {
  if (!rawUrl) {
    return null
  }
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return null
  }
}

export function projectBotVaultMeta(entry: StoredVaultEntry): PelagoCredentialVaultBotMeta {
  const entrySecrets = collectEntrySecretValues(entry)
  const clean = (v: string) => scrubDirectToolText(v, entrySecrets)
  const safeUrl = sanitizeVaultUrlForBot(entry.url)
  return {
    id: entry.id,
    ...(entry.alias ? { alias: entry.alias } : {}),
    label: clean(entry.label),
    category: entry.category,
    serviceName: clean(entry.serviceName),
    loginIdentifier: clean(entry.loginIdentifier),
    url: safeUrl ? clean(safeUrl) : null,
    ...(entry.toolServer ? { isToolServerKey: true as const } : {}),
    ...(entry.howToUse ? { howToUse: clean(entry.howToUse) } : {}),
    ...(entry.proxy
      ? {
          proxy: {
            ...entry.proxy,
            allowedHosts: [...entry.proxy.allowedHosts],
            ...(entry.proxy.oauth2
              ? {
                  oauth2: {
                    ...entry.proxy.oauth2,
                    tokenUrl:
                      sanitizeVaultUrlForBot(entry.proxy.oauth2.tokenUrl) ??
                      clean(entry.proxy.oauth2.tokenUrl)
                  }
                }
              : {})
          }
        }
      : {}),
    ...(entry.standingCalls ? { standingCalls: entry.standingCalls.map((call) => ({ ...call })) } : {}),
    ...(entry.computer ? { computer: { ...entry.computer } } : {})
  }
}

export function toVaultSummary(entry: StoredVaultEntry): PelagoCredentialVaultSummary {
  const { secretValue: _s1, secondarySecret: _s2, recoveryNotes: _s3, ...meta } = entry
  return {
    ...meta,
    tags: [...entry.tags],
    authorizedDepartmentIds: [...entry.authorizedDepartmentIds],
    authorizedBotIds: [...entry.authorizedBotIds],
    ...(entry.standingCalls ? { standingCalls: entry.standingCalls.map((call) => ({ ...call })) } : {}),
    ...(entry.toolServer ? { toolServer: { ...entry.toolServer } } : {}),
    ...(entry.computer ? { computer: { ...entry.computer } } : {}),
    ...(entry.proxy
      ? {
          proxy: {
            ...entry.proxy,
            allowedHosts: [...entry.proxy.allowedHosts],
            ...(entry.proxy.oauth2 ? { oauth2: { ...entry.proxy.oauth2 } } : {})
          }
        }
      : {}),
    hasSecret: Boolean(entry.secretValue),
    hasSecondarySecret: Boolean(entry.secondarySecret),
    hasRecoveryNotes: Boolean(entry.recoveryNotes)
  }
}

export function pushVaultAudit(
  payload: VaultEnvelopePayload,
  action: PelagoCredentialVaultAuditAction,
  entryId: string,
  entryLabel: string,
  detail: string | null = null
): void {
  payload.audits.unshift({
    id: randomUUID(),
    timestamp: Date.now(),
    action,
    entryId,
    entryLabel,
    detail
  })
  if (payload.audits.length > VAULT_MAX_AUDITS) {
    payload.audits.length = VAULT_MAX_AUDITS
  }
}

/** False, and nothing changed, when the entry is no longer the one the service renewed its token for. */
export function takeRotatedRefreshToken(
  entry: StoredVaultEntry,
  input: { expectedUpdatedAt: number; rotatedRefreshToken: string; expectedPreviousRefreshToken?: string | null }
): boolean {
  const { expectedPreviousRefreshToken: previous } = input
  if (
    entry.updatedAt !== input.expectedUpdatedAt ||
    entry.proxy?.authScheme !== 'oauth2_refresh_token' ||
    entry.secondarySecret === input.rotatedRefreshToken ||
    (previous !== undefined && (entry.secondarySecret?.trim() ?? null) !== (previous?.trim() ?? null))
  ) {
    return false
  }
  entry.secondarySecret = input.rotatedRefreshToken
  return true
}

export function pruneAclInVaultPayload(
  payload: VaultEnvelopePayload,
  kind: 'department' | 'bot',
  targetId: string
): string[] {
  const touchedEntryIds: string[] = []
  for (const entry of payload.entries) {
    if (kind === 'department' && entry.authorizedDepartmentIds.includes(targetId)) {
      entry.authorizedDepartmentIds = entry.authorizedDepartmentIds.filter((id) => id !== targetId)
      if (entry.visibility === 'departments' && entry.authorizedDepartmentIds.length === 0) {
        entry.visibility = 'owner_only'
      }
      entry.updatedAt = Date.now()
      pushVaultAudit(payload, 'acl_changed', entry.id, entry.label, `pruned_dept=${targetId}`)
      touchedEntryIds.push(entry.id)
    } else if (kind === 'bot' && entry.authorizedBotIds.includes(targetId)) {
      entry.authorizedBotIds = entry.authorizedBotIds.filter((id) => id !== targetId)
      if (entry.visibility === 'bots' && entry.authorizedBotIds.length === 0) {
        entry.visibility = 'owner_only'
      }
      entry.updatedAt = Date.now()
      pushVaultAudit(payload, 'acl_changed', entry.id, entry.label, `pruned_bot=${targetId}`)
      touchedEntryIds.push(entry.id)
    }
  }
  return touchedEntryIds
}
