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

/** Localizes known vault RPC errors (keychain unavailable, mock keychain, ACL/payment guards). */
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
  return message
}
