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
  PelagoVaultTestConnectivityInput,
  PelagoVaultTestConnectivityResult,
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

export function testPelagoVaultConnectivity(
  input: PelagoVaultTestConnectivityInput,
  target?: ZtcSharedRuntimeTarget
): Promise<PelagoVaultTestConnectivityResult> {
  return callRuntimeRpc(resolveTarget(target), 'bots.vault.testConnectivity', input)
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
    case 'proxy_used':
      return t('pelago.vault.audit.proxyUsed', 'Called for employee')
    case 'proxy_denied':
      return t('pelago.vault.audit.proxyDenied', 'Request blocked')
    case 'proxy_tested':
      return t('pelago.vault.audit.proxyTested', 'Connection test')
    case 'mcp_injected':
      return t('pelago.vault.audit.mcpInjected', 'Filled into tool')
  }
}

const VAULT_CATEGORY_SET: ReadonlySet<string> = new Set<PelagoVaultCategory>([
  'email',
  'google_account',
  'social_media',
  'dev_service',
  'other'
])

/** Why a call ran: an answer of the owner, a whole matter, an address allowed for good, or no question at all. */
function vaultAuditBasisLabel(basis: string | undefined, t: Translate): string | null {
  const [kind, id = ''] = basis?.split(':') ?? []
  switch (kind) {
    case 'asked':
      return t('pelago.vault.auditBasis.asked', 'you approved it ({{id}})', { id })
    case 'matter':
      return t('pelago.vault.auditBasis.matter', 'you approved the whole matter ({{id}})', { id })
    case 'address_rule':
      return t('pelago.vault.auditBasis.addressRule', 'you allowed this address for good')
    case 'chat':
      return t('pelago.vault.auditBasis.chat', 'you approved it in the chat')
    case 'read':
      return t('pelago.vault.auditBasis.read', 'reading asks nobody')
    case 'mode':
      return t('pelago.vault.auditBasis.mode', 'your approval mode does not ask about it')
    default:
      return null
  }
}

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
        ? t('pelago.vault.passwordShort', 'Primary Secret')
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
        ? t('pelago.vault.aclOwnerOnly', 'Private')
        : vis === 'departments'
          ? t('pelago.vault.auditVisDepartments', 'Departments')
          : vis === 'bots'
            ? t('pelago.vault.auditVisBots', 'Employees')
            : vis === 'all_bots'
              ? t('pelago.vault.auditVisAll', 'All employees')
              : vis
    return t('pelago.vault.auditDetailVisibility', 'Access: {{value}}', { value: visLabel })
  }
  if (raw.startsWith('standing_add=')) {
    return t('pelago.vault.auditStandingAdd', 'No longer asks about {{value}}', {
      value: raw.slice('standing_add='.length)
    })
  }
  if (raw.startsWith('pruned_dept=')) {
    return t('pelago.vault.auditPrunedDept', 'Removed deleted department access')
  }
  if (raw.startsWith('pruned_bot=')) {
    return t('pelago.vault.auditPrunedBot', 'Removed deleted employee access')
  }
  if (raw === 'oauth2_token_ok=true') {
    return t('pelago.vault.auditOAuthOk', 'OAuth2 token check passed')
  }
  if (
    raw.includes('host=') ||
    raw.includes('mcp=') ||
    raw.includes('reason=') ||
    raw.includes('method=') ||
    raw.includes('oauth2_token_ok=')
  ) {
    const kv = new Map<string, string>()
    for (const part of raw.split(/\s+/)) {
      const eq = part.indexOf('=')
      if (eq > 0) {
        kv.set(part.slice(0, eq), part.slice(eq + 1))
      }
    }
    const mcp = kv.get('mcp')
    const host = kv.get('host')
    const method = kv.get('method')
    const status = kv.get('status')
    const reason = kv.get('reason')
    const oauthOk = kv.get('oauth2_token_ok')
    const rawDownload = kv.get('download')
    const segments: string[] = []
    if (mcp) {
      segments.push(`MCP ${mcp}`)
    }
    if (method && host) {
      segments.push(`${method} ${host}`)
    } else if (method) {
      segments.push(method)
    } else if (host) {
      segments.push(host)
    }
    if (oauthOk === 'true') {
      segments.push(t('pelago.vault.auditOAuthOk', 'OAuth2 token check passed'))
    } else if (oauthOk === 'false') {
      segments.push(t('pelago.vault.auditOAuthFail', 'OAuth2 token exchange failed'))
    }
    if (status) {
      segments.push(status === 'error' ? t('pelago.vault.auditReasonFailed', 'Blocked or request failed') : `HTTP ${status}`)
    }
    const basis = vaultAuditBasisLabel(kv.get('basis'), t)
    if (basis) {
      segments.push(basis)
    }
    if (rawDownload) {
      let decodedName = rawDownload
      try {
        decodedName = decodeURIComponent(rawDownload)
      } catch {
        // Keep raw name if already plain.
      }
      segments.push(t('pelago.vault.auditDownload', 'Saved {{file}}', { file: decodedName }))
    }
    if (reason) {
      const reasonMap: Record<string, string> = {
        unauthorized: t('pelago.vault.auditReasonRevoked', 'Unauthorized / revoked'),
        post_approval_revoked: t('pelago.vault.auditReasonRevoked', 'Unauthorized / revoked'),
        precheck_denied: t('pelago.vault.auditReasonPrecheck', 'Blocked by pre-execution policy'),
        blocked_or_failed: t('pelago.vault.auditReasonFailed', 'Blocked or request failed'),
        read_only: t('pelago.vault.auditReasonReadOnly', 'Read-only policy'),
        host_not_allowed: t('pelago.vault.auditReasonHost', 'Website not allowed'),
        proxy_disabled: t('pelago.vault.auditReasonProxyOff', 'Safe forwarding is off'),
        missing_secret: t('pelago.vault.auditReasonMissingSecret', 'Secret field empty'),
        unavailable: t('pelago.vault.auditReasonUnavailable', 'Vault locked')
      }
      segments.push(
        reason.startsWith('revoked_')
          ? t('pelago.vault.auditReasonRevoked', 'Unauthorized / revoked')
          : (reasonMap[reason] ?? reason)
      )
    }
    if (segments.length > 0) {
      return segments.join(' · ')
    }
  }
  return raw
}
