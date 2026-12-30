// One call of a saved service: a method and an address without query. The service's own address is one of them,
// and so is every address the owner allowed for good.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PELAGO_VAULT_MAIN_CALL_METHODS = ['GET', 'POST', 'PUT', 'PATCH'] as const
/** GET is not asked about to begin with, and DELETE is always asked about. */
export const PELAGO_VAULT_STANDING_METHODS = ['POST', 'PUT', 'PATCH'] as const
export const PELAGO_VAULT_MAX_STANDING_CALLS = 50
const MAX_ADDRESS_LENGTH = 512

export type PelagoVaultMainCall = {
  method: (typeof PELAGO_VAULT_MAIN_CALL_METHODS)[number]
  address: string
}
export type PelagoVaultStandingCall = {
  method: (typeof PELAGO_VAULT_STANDING_METHODS)[number]
  address: string
}

const addressSchema = () => z.string().trim().min(1).max(MAX_ADDRESS_LENGTH)

export const PelagoVaultMainCallSchema = lazyZodSchema(() =>
  z.strictObject({ method: z.enum(PELAGO_VAULT_MAIN_CALL_METHODS), address: addressSchema() })
)
export const PelagoVaultStandingCallSchema = lazyZodSchema(() =>
  z.strictObject({ method: z.enum(PELAGO_VAULT_STANDING_METHODS), address: addressSchema() })
)

/** Origin and path, as both sides of every comparison are written; null when it is no plain web address. */
export function vaultCallAddress(raw: string): string | null {
  const text = raw.trim()
  if (!text || /\p{Cc}/u.test(text)) {
    return null
  }
  try {
    const url = new URL(text)
    const isPlain =
      (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
    const address = `${url.origin}${url.pathname}`
    return isPlain && address.length <= MAX_ADDRESS_LENGTH ? address : null
  } catch {
    return null
  }
}

/** The same method at exactly the same address. */
export function isSameVaultCall(
  call: { method: string; address: string },
  other: { method: string; address: string }
): boolean {
  const address = vaultCallAddress(call.address)
  return (
    address !== null &&
    call.method === other.method.toUpperCase() &&
    address === vaultCallAddress(other.address)
  )
}

/** The list as it is stored: https only, each call once; what the credential may not reach falls out. */
export function normalizeStandingCalls(
  calls: readonly PelagoVaultStandingCall[],
  isReachable: (url: URL) => boolean
): PelagoVaultStandingCall[] {
  const kept: PelagoVaultStandingCall[] = []
  for (const { method, address: raw } of calls) {
    const address = vaultCallAddress(raw)
    if (
      address?.startsWith('https://') &&
      PELAGO_VAULT_STANDING_METHODS.includes(method) &&
      isReachable(new URL(address)) &&
      !kept.some((call) => call.method === method && call.address === address)
    ) {
      kept.push({ method, address })
    }
  }
  return kept.slice(0, PELAGO_VAULT_MAX_STANDING_CALLS)
}
