// Typed renderer RPC client & display helpers for Pelago Shared Brain Local Encrypted Credential Vault.
import type { Translate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { SecretSealing } from '../../../../../../shared/secure-storage/secret-store'
import type {
  PelagoCredentialVaultAuditAction,
  PelagoCredentialVaultAuditEntry,
  PelagoCredentialVaultSecretFields,
  PelagoCredentialVaultSummary,
  PelagoVaultCategory,
  PelagoVaultUpsertInput
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const resolveTarget = (target?: ZtcSharedRuntimeTarget): ZtcSharedRuntimeTarget =>
  target ?? ownBotHost().target

export type PelagoVaultListResponse = {
  available: boolean
  protection: SecretSealing | null
  reason?: string
  entries: PelagoCredentialVaultSummary[]
}

export function listPelagoVaultEntries(
  target?: ZtcSharedRuntimeTarget
): Promise<PelagoVaultListResponse> {
  return callRuntimeRpc(resolveTarget(target), 'bots.vault.list', {})
}

export function upsertPelagoVaultEntry(
  input: PelagoVaultUpsertInput,
  target?: ZtcSharedRuntimeTarget
): Promise<{ entry: PelagoCredentialVaultSummary }> {
  return callRuntimeRpc(resolveTarget(target), 'bots.vault.upsert', input)
}

export function deletePelagoVaultEntry(
  id: string,
  target?: ZtcSharedRuntimeTarget
): Promise<{ deleted: boolean }> {
  return callRuntimeRpc(resolveTarget(target), 'bots.vault.delete', { id })
}

export function revealPelagoVaultSecret(
  id: string,
  target?: ZtcSharedRuntimeTarget
): Promise<PelagoCredentialVaultSecretFields> {
  return callRuntimeRpc(resolveTarget(target), 'bots.vault.revealSecret', { id })
}

export function copyPelagoVaultSecret(
  id: string,
  field: keyof PelagoCredentialVaultSecretFields,
  target?: ZtcSharedRuntimeTarget
): Promise<{ copied: boolean; value: string | null; clearAfterSeconds: number }> {
  return callRuntimeRpc(resolveTarget(target), 'bots.vault.copySecret', { id, field })
}

export function listPelagoVaultAudit(
  limit = 40,
  target?: ZtcSharedRuntimeTarget
): Promise<{ audits: PelagoCredentialVaultAuditEntry[] }> {
  return callRuntimeRpc(resolveTarget(target), 'bots.vault.audit', { limit })
}

export function vaultCategoryLabel(category: PelagoVaultCategory, t: Translate): string {
  switch (category) {
    case 'email':
      return t('pelago.vault.cat.email', 'Email & Mail')
    case 'google_account':
      return t('pelago.vault.cat.google', 'Google & General')
    case 'social_media':
      return t('pelago.vault.cat.social', 'Social & Media')
    case 'dev_service':
      return t('pelago.vault.cat.dev', 'Dev & Services')
    case 'other':
      return t('pelago.vault.cat.other', 'Other Accounts')
  }
}

export function vaultAuditActionLabel(
  action: PelagoCredentialVaultAuditAction,
  t: Translate
): string {
  switch (action) {
    case 'created':
      return t('pelago.vault.audit.created', 'Created')
    case 'updated':
      return t('pelago.vault.audit.updated', 'Updated')
    case 'deleted':
      return t('pelago.vault.audit.deleted', 'Deleted')
    case 'revealed':
      return t('pelago.vault.audit.revealed', 'Revealed')
    case 'copied':
      return t('pelago.vault.audit.copied', 'Copied')
    case 'acl_changed':
      return t('pelago.vault.audit.aclChanged', 'Access updated')
  }
}

const VAULT_CATEGORY_SET: ReadonlySet<string> = new Set<PelagoVaultCategory>([
  'email',
  'google_account',
  'social_media',
  'dev_service',
  'other'
])

export function formatVaultAuditDetail(
  detail: string | null | undefined,
  t: Translate
): string | null {
  const raw = detail?.trim()
  if (!raw) {
    return null
  }
  if (raw.startsWith('field=')) {
    const field = raw.slice('field='.length)
    const fieldLabel =
      field === 'secretValue'
        ? t('pelago.vault.passwordShort', 'Password')
        : field === 'secondarySecret'
          ? t('pelago.vault.tokenShort', 'Token')
          : field === 'recoveryNotes'
            ? t('pelago.vault.recoveryShort', '2FA / Note')
            : field
    return t('pelago.vault.auditDetailField', 'Field: {{value}}', { value: fieldLabel })
  }
  if (raw.startsWith('category=')) {
    const cat = raw.slice('category='.length)
    const catLabel = VAULT_CATEGORY_SET.has(cat)
      ? vaultCategoryLabel(cat as PelagoVaultCategory, t)
      : cat
    return t('pelago.vault.auditDetailCategory', 'Category: {{value}}', { value: catLabel })
  }
  if (raw.startsWith('visibility=')) {
    const vis = raw.slice('visibility='.length)
    const visLabel =
      vis === 'owner_only'
        ? t('pelago.vault.aclOwnerOnly', 'Private (Owner only)')
        : vis === 'departments'
          ? t('pelago.vault.auditVisDepartments', 'Departments')
          : vis === 'bots'
            ? t('pelago.vault.auditVisBots', 'Employees')
            : vis
    return t('pelago.vault.auditDetailVisibility', 'Access: {{value}}', { value: visLabel })
  }
  return raw
}
