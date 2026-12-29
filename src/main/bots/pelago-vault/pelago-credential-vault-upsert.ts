// Writes one entry into the opened vault, with the passwords that waited for it.
import { randomUUID } from 'node:crypto'
import { detectForbiddenPaymentCredential } from '../../../shared/ztc-bots/pelago-credential-vault-guard'
import { pushVaultAudit } from './pelago-credential-vault-helpers'
import {
  buildUpsertedVaultEntry,
  PelagoCredentialVaultError,
  type StoredVaultEntry,
  type VaultEnvelopePayload,
  type VaultUpsertInput
} from './pelago-credential-vault-io'
import { assertHowToUseHoldsNoSecret } from './pelago-credential-vault-owner-words'
import { assertUniqueVaultAlias } from './pelago-credential-vault-proxy-resolver'
import { dropKeptSecretsIn, keptSecretIn } from './pelago-kept-secrets'

const MAX_ENTRIES = 200

export type KeptSecretsForEntry = { secretRef?: string; secondarySecretRef?: string }

export type VaultEntryUpsert = {
  entry: StoredVaultEntry
  change: 'created' | 'updated' | 'acl_changed'
  /** The backup of the file before must go. */
  isSecretChanged: boolean
}

export function upsertVaultEntryIn(
  payload: VaultEnvelopePayload,
  input: VaultUpsertInput,
  kept: KeptSecretsForEntry,
  now: number
): VaultEntryUpsert {
  const valueOf = (ref: string): string => keptSecretIn(payload, ref, now).value
  const filled: VaultUpsertInput = {
    ...input,
    ...(kept.secretRef ? { secretValue: valueOf(kept.secretRef) } : {}),
    ...(kept.secondarySecretRef ? { secondarySecret: valueOf(kept.secondarySecretRef) } : {})
  }
  const guard = detectForbiddenPaymentCredential(filled)
  if (guard.blocked) {
    throw new PelagoCredentialVaultError('payment_blocked', guard.message)
  }
  const index = input.id ? payload.entries.findIndex((entry) => entry.id === input.id) : -1
  const existing = payload.entries[index] ?? null
  if (input.id && !existing) {
    throw new PelagoCredentialVaultError('not_found', `Vault entry not found: ${input.id}`)
  }
  if (!existing && payload.entries.length >= MAX_ENTRIES) {
    throw new PelagoCredentialVaultError('limit', `Maximum of ${MAX_ENTRIES} vault entries reached.`)
  }
  const newId = `v_${randomUUID().replace(/-/g, '').slice(0, 16)}`
  const { nextEntry: entry, aclChanged, secretsMutated } = buildUpsertedVaultEntry(filled, existing, newId, now)
  assertUniqueVaultAlias(payload.entries, entry.alias, existing?.id)
  assertHowToUseHoldsNoSecret(entry, payload.entries.filter(({ id }) => id !== entry.id))
  if (existing) {
    payload.entries[index] = entry
    pushVaultAudit(payload, aclChanged ? 'acl_changed' : 'updated', entry.id, entry.label, aclChanged ? `visibility=${entry.visibility}` : null)
  } else {
    payload.entries.unshift(entry)
    pushVaultAudit(payload, 'created', entry.id, entry.label, `category=${entry.category}`)
  }
  const taken = dropKeptSecretsIn(
    payload,
    [kept.secretRef, kept.secondarySecretRef].filter((ref) => ref !== undefined)
  )
  return {
    entry,
    change: existing ? (aclChanged ? 'acl_changed' : 'updated') : 'created',
    isSecretChanged: secretsMutated || taken > 0
  }
}

/** The token a service gave in place of the last one; false when the entry changed meanwhile. */
export function rotateRefreshTokenIn(
  payload: VaultEnvelopePayload,
  input: {
    entryId: string
    expectedUpdatedAt: number
    rotatedRefreshToken: string
    expectedPreviousRefreshToken?: string | null
  }
): boolean {
  const { rotatedRefreshToken, expectedPreviousRefreshToken: previous } = input
  const entry = payload.entries.find(({ id }) => id === input.entryId)
  if (
    !entry ||
    entry.updatedAt !== input.expectedUpdatedAt ||
    entry.proxy?.authScheme !== 'oauth2_refresh_token' ||
    entry.secondarySecret === rotatedRefreshToken ||
    (previous !== undefined && (entry.secondarySecret?.trim() ?? null) !== (previous?.trim() ?? null))
  ) {
    return false
  }
  entry.secondarySecret = rotatedRefreshToken
  pushVaultAudit(payload, 'proxy_used', entry.id, entry.label, 'oauth2_refresh_token_rotated')
  return true
}
