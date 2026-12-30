// What the owner writes for employees, and the addresses they allow for good.
import type { PelagoComputerUse } from '../../../shared/ztc-bots/pelago-company-tool'
import {
  isSameVaultCall,
  matchesVaultAllowedHost,
  normalizeStandingCalls,
  PELAGO_VAULT_MAX_STANDING_CALLS,
  type PelagoVaultProxyConfig,
  type PelagoVaultStandingCall
} from '../../../shared/ztc-bots/pelago-credential-vault-proxy'
import { containsOutboundSecret } from '../../pelago-direct/pelago-direct-web-url-guard'
import {
  collectEntrySecretValues,
  PelagoCredentialVaultError,
  type StoredVaultEntry
} from './pelago-credential-vault-io'

/** The call an answered request was about, with the credential as it was when the owner saw it. */
export type VaultStandingCallRequest = {
  entryId: string
  entryUpdatedAt: number
  call: PelagoVaultStandingCall
}

const squeezed = (text: string): string => text.replace(/\s+/g, '').toLowerCase()

/** Employees and their AI model read this text, so no saved key may stand in it, whole or split over lines. */
export function assertHowToUseHoldsNoSecret(
  entry: StoredVaultEntry,
  others: readonly StoredVaultEntry[]
): void {
  const text = entry.howToUse
  if (!text) {
    return
  }
  const own = collectEntrySecretValues(entry, 4)
  const foreign = others.flatMap(({ secretValue, secondarySecret }) =>
    [secretValue, secondarySecret].flatMap((value) => (value && value.trim().length >= 8 ? [value.trim()] : []))
  )
  const plain = squeezed(text)
  if (
    containsOutboundSecret(text, [...own, ...foreign]) ||
    [...own, ...foreign].some((secret) => plain.includes(squeezed(secret)))
  ) {
    throw new PelagoCredentialVaultError(
      'validation',
      'The text for employees contains a key or something that looks like one. Take it out: Pelago adds the key itself.'
    )
  }
}

function reachableStandingCalls(
  calls: readonly PelagoVaultStandingCall[],
  proxy: PelagoVaultProxyConfig | null | undefined
): PelagoVaultStandingCall[] {
  return proxy?.enabled
    ? normalizeStandingCalls(calls, (url) =>
        matchesVaultAllowedHost(url, proxy.allowedHosts, proxy.allowPrivateNetwork)
      )
    : []
}

/** Writes the owner's "do not ask again" on the credential they saw. `updatedAt` stays: other calls that were
 *  approved meanwhile must not look stale because of it. False when it was there already. */
export function allowCallForGood(
  entry: StoredVaultEntry | undefined,
  request: VaultStandingCallRequest
): boolean {
  if (!entry || entry.updatedAt !== request.entryUpdatedAt) {
    throw new PelagoCredentialVaultError(
      'validation',
      'The saved key was changed or removed meanwhile, so its address was not remembered.'
    )
  }
  const existing = entry.standingCalls ?? []
  if (existing.some((call) => isSameVaultCall(call, request.call))) {
    return false
  }
  const next = reachableStandingCalls([...existing, request.call], entry.proxy)
  if (!next.some((call) => isSameVaultCall(call, request.call))) {
    throw new PelagoCredentialVaultError(
      existing.length >= PELAGO_VAULT_MAX_STANDING_CALLS ? 'limit' : 'validation',
      'This address could not be remembered for this key.'
    )
  }
  entry.standingCalls = next
  return true
}

/** Removes matching standing calls from a saved web service entry. Returns removed calls for audit. */
export function removeStandingCallsMatching(
  entry: StoredVaultEntry | undefined,
  matches: (call: PelagoVaultStandingCall) => boolean,
  now = Date.now()
): PelagoVaultStandingCall[] {
  const existing = entry?.standingCalls ?? []
  if (!entry || existing.length === 0) {
    return []
  }
  const removed = existing.filter(matches)
  if (removed.length === 0) {
    return []
  }
  const remaining = existing.filter((call) => !matches(call))
  if (remaining.length > 0) {
    entry.standingCalls = remaining
  } else {
    delete entry.standingCalls
  }
  entry.updatedAt = now
  return removed
}

/** Changes `computer.use` ('free' | 'ask') on a saved server entry without altering secrets. */
export function updateComputerUse(
  entry: StoredVaultEntry | undefined,
  use: PelagoComputerUse,
  now = Date.now()
): boolean {
  if (!entry?.computer || entry.computer.use === use) {
    return false
  }
  entry.computer = { ...entry.computer, use }
  entry.updatedAt = now
  return true
}
