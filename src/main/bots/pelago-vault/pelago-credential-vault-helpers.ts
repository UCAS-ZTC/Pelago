// Summary, audit-log, and ACL pruning helpers for Pelago Credential Vault.
import { randomUUID } from 'node:crypto'
import type {
  PelagoCredentialVaultAuditAction,
  PelagoCredentialVaultSummary
} from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { StoredVaultEntry, VaultEnvelopePayload } from './pelago-credential-vault-io'

export const VAULT_MAX_AUDITS = 200

export function toVaultSummary(entry: StoredVaultEntry): PelagoCredentialVaultSummary {
  const { secretValue: _s1, secondarySecret: _s2, recoveryNotes: _s3, ...meta } = entry
  return {
    ...meta,
    tags: [...entry.tags],
    authorizedDepartmentIds: [...entry.authorizedDepartmentIds],
    authorizedBotIds: [...entry.authorizedBotIds],
    ...(entry.proxy
      ? { proxy: { ...entry.proxy, allowedHosts: [...entry.proxy.allowedHosts] } }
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

export function pruneAclInVaultPayload(
  payload: VaultEnvelopePayload,
  kind: 'department' | 'bot',
  targetId: string
): number {
  let touched = 0
  for (const entry of payload.entries) {
    if (kind === 'department' && entry.authorizedDepartmentIds.includes(targetId)) {
      entry.authorizedDepartmentIds = entry.authorizedDepartmentIds.filter((id) => id !== targetId)
      if (entry.visibility === 'departments' && entry.authorizedDepartmentIds.length === 0) {
        entry.visibility = 'owner_only'
      }
      entry.updatedAt = Date.now()
      pushVaultAudit(payload, 'acl_changed', entry.id, entry.label, `pruned_dept=${targetId}`)
      touched++
    } else if (kind === 'bot' && entry.authorizedBotIds.includes(targetId)) {
      entry.authorizedBotIds = entry.authorizedBotIds.filter((id) => id !== targetId)
      if (entry.visibility === 'bots' && entry.authorizedBotIds.length === 0) {
        entry.visibility = 'owner_only'
      }
      entry.updatedAt = Date.now()
      pushVaultAudit(payload, 'acl_changed', entry.id, entry.label, `pruned_bot=${targetId}`)
      touched++
    }
  }
  return touched
}
