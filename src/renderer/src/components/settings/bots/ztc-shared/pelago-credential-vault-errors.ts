// Maps backend Pelago Credential Vault sealing reasons & RPC errors to localized user guidance.
import type { Translate } from '@/i18n/use-translate'
import type { SecretSealing } from '../../../../../../shared/secure-storage/secret-store'

const MOCK_KEYCHAIN_RE = /mock\s*keychain|--use-mock-keychain/i
const KEYRING_OBFUSCATED_RE =
  /basic_text|built-in\s+key|obfuscated|keyring\s+service|gnome-keyring|gnome-libsecret|kwallet/i
const HOST_KEY_ONLY_RE = /headless\s+server|host[- ]key/i
const KEYCHAIN_UNAVAILABLE_RE =
  /os\s+keychain|os\s+keyring|os\s+encryption|dpapi|encryption\s+is\s+unavailable|keychain\s+sealing|secretstore\s+not\s+initialized|unencrypted|refusing\s+to\s+(?:unlock|save|access)/i
const LOCAL_OWNER_ONLY_RE = /local\s+desktop\s+owner/i
const PAYMENT_BLOCKED_RE =
  /payment\s+card|bank\s+card|credit\s+card|debit\s+card|seed\s+phrase|mnemonic|cvv|pin\b/i

function mockKeychainCopy(t: Translate): string {
  return t(
    'ztc.vault.mockKeychainUnavailable',
    'OS encryption is running in mock keychain mode (--use-mock-keychain), so Pelago refuses to unlock the Credential Archive. Restart Pelago normally with your system keychain enabled.'
  )
}

function keyringObfuscatedCopy(t: Translate): string {
  return t(
    'ztc.vault.keyringObfuscated',
    'Your desktop keyring is not active (secrets would only be obfuscated with a built-in key). Unlock gnome-keyring or kwallet (or launch with --password-store=gnome-libsecret / kwallet6) and restart Pelago.'
  )
}

function hostKeyOnlyCopy(t: Translate): string {
  return t(
    'ztc.vault.hostKeyOnly',
    'Only a host-local key is available instead of an OS keychain. Pelago keeps the Credential Archive locked unless real OS keychain / DPAPI encryption is active.'
  )
}

function keychainUnavailableCopy(t: Translate): string {
  return t(
    'ztc.vault.keychainUnavailable',
    'OS keychain / DPAPI encryption is unavailable on this device. Unlock your system keychain in a logged-in desktop session and restart Pelago to use the Credential Archive.'
  )
}

function combinedReasonText(
  reason: string | undefined,
  protection: SecretSealing | null | undefined
): string {
  const parts: string[] = []
  if (reason) {
    parts.push(reason)
  }
  if (protection?.kind === 'none' && protection.reason) {
    parts.push(protection.reason)
  } else if (protection?.kind === 'host-key' && protection.warning) {
    parts.push(protection.warning)
  }
  return parts.join(' ')
}

/** Localizes why the Credential Vault failed closed without exposing raw English backend text. */
export function formatPelagoVaultUnavailableReason(
  state: { protection?: SecretSealing | null; reason?: string },
  t: Translate
): string {
  const detail = combinedReasonText(state.reason, state.protection)
  if (MOCK_KEYCHAIN_RE.test(detail)) {
    return mockKeychainCopy(t)
  }
  if (KEYRING_OBFUSCATED_RE.test(detail)) {
    return keyringObfuscatedCopy(t)
  }
  if (state.protection?.kind === 'host-key' || HOST_KEY_ONLY_RE.test(detail)) {
    return hostKeyOnlyCopy(t)
  }
  return keychainUnavailableCopy(t)
}

const DUPLICATE_ALIAS_RE = /Vault alias "([^"]+)" is already used by "([^"]+)"/i
const INVALID_HEADER_RE = /Invalid custom auth header name/i
const INVALID_QUERY_RE = /Invalid auth query parameter name/i
const INVALID_URL_RE = /URL must start with http:\/\/ or https:\/\//i
const PROXY_HOSTS_REQUIRED_RE = /requires at least one valid allowed host/i
const VAULT_LIMIT_RE = /Maximum of \d+ vault entries reached/i
const VAULT_CORRUPT_RE = /decrypt or parse credential vault|vault payload is malformed|Unrecognized encrypted/i
const GENERIC_VAULT_OP_FAILED_RE = /^Pelago Credential Vault operation failed\.?$/i

/** Localizes known vault RPC errors (keychain unavailable, mock keychain, ACL/payment/proxy guards). */
export function formatPelagoVaultError(error: unknown, t: Translate, fallback: string): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const message = raw.trim()
  if (!message) {
    return fallback
  }
  if (MOCK_KEYCHAIN_RE.test(message)) {
    return mockKeychainCopy(t)
  }
  if (KEYRING_OBFUSCATED_RE.test(message)) {
    return keyringObfuscatedCopy(t)
  }
  if (HOST_KEY_ONLY_RE.test(message)) {
    return hostKeyOnlyCopy(t)
  }
  if (KEYCHAIN_UNAVAILABLE_RE.test(message)) {
    return keychainUnavailableCopy(t)
  }
  if (LOCAL_OWNER_ONLY_RE.test(message)) {
    return t(
      'ztc.vault.localOwnerOnlyError',
      'Only the local desktop owner can access or modify the Pelago Credential Archive.'
    )
  }
  if (PAYMENT_BLOCKED_RE.test(message)) {
    return t(
      'pelago.vault.paymentBlocked',
      'Payment cards, bank passwords, and crypto seed phrases are not permitted in Pelago Vault.'
    )
  }
  const dupMatch = DUPLICATE_ALIAS_RE.exec(message)
  if (dupMatch) {
    return t(
      'pelago.vault.duplicateAliasError',
      'Alias "{{alias}}" is already used by "{{owner}}". Choose a unique alias.',
      { alias: dupMatch[1]!, owner: dupMatch[2]! }
    )
  }
  if (INVALID_HEADER_RE.test(message)) {
    return t(
      'pelago.vault.invalidHeaderNameError',
      'Invalid or forbidden custom HTTP header name (use letters, digits, hyphens, or underscores; Host/Cookie are forbidden).'
    )
  }
  if (INVALID_QUERY_RE.test(message)) {
    return t(
      'pelago.vault.invalidQueryParamError',
      'Invalid query parameter name (use letters, digits, dots, hyphens, or underscores).'
    )
  }
  if (INVALID_URL_RE.test(message)) {
    return t(
      'pelago.vault.invalidUrlError',
      'Sign-in URL must start with http:// or https:// without embedded credentials.'
    )
  }
  if (PROXY_HOSTS_REQUIRED_RE.test(message)) {
    return t(
      'pelago.vault.proxyHostsRequired',
      'Enter at least one valid allowed host before enabling Controlled Execution Proxy.'
    )
  }
  if (VAULT_LIMIT_RE.test(message)) {
    return t('pelago.vault.limitReachedError', 'Maximum number of credential vault entries reached.')
  }
  if (VAULT_CORRUPT_RE.test(message)) {
    return t(
      'pelago.vault.corruptVaultError',
      'Could not decrypt or parse the local credential vault.'
    )
  }
  if (GENERIC_VAULT_OP_FAILED_RE.test(message)) {
    return fallback
  }
  return message
}
