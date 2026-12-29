// The short way through the vault form: one full address, from which the allowed website, the base address and
// the test address follow.
import {
  isPrivateOrLoopbackHostname,
  isSameVaultCall,
  matchesVaultAllowedHost,
  normalizeVaultAllowedHostRule,
  parseVaultAllowedHostsWithInvalid,
  PELAGO_VAULT_STANDING_METHODS,
  vaultCallAddress,
  type PelagoVaultAuthScheme,
  type PelagoVaultMainCall,
  type PelagoVaultStandingCall
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { VaultServicePreset } from './pelago-credential-vault-presets'
import type { VaultProxyFormState } from './pelago-credential-vault-proxy-state'

export type VaultServiceState = {
  address: string
  method: PelagoVaultMainCall['method']
  /** An entry saved before stays as it is until the owner changes its address or method. */
  isAddressTouched: boolean
  /** "Only a query, no need to ask me each time", for the address above. */
  isAllowedForGood: boolean
  /** Further addresses allowed for good. */
  otherCalls: PelagoVaultStandingCall[]
  howToUse: string
  sample: string
  sampleHeaders?: Record<string, string>
}

export const DEFAULT_POST_SAMPLE = '{"query":"test"}'

export type ServiceAddress = {
  /** Without the part after `?`. */
  address: string
  origin: string
  host: string
  query: string
  problem: 'http' | 'private' | null
}

/** Reads what a person types or pastes; null while it is no address yet. */
export function readServiceAddress(raw: string, allowPrivateNetwork: boolean): ServiceAddress | null {
  const typed = raw.trim()
  const text = /^[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:[/?]|$)/.test(typed) ? `https://${typed}` : typed
  const address = vaultCallAddress(text)
  if (!address) {
    return null
  }
  const url = new URL(text)
  const isPrivate = isPrivateOrLoopbackHostname(url.hostname)
  return {
    address,
    origin: url.origin,
    host: url.host,
    query: url.search.slice(1),
    problem:
      isPrivate && !allowPrivateNetwork
        ? 'private'
        : !isPrivate && url.protocol === 'http:'
          ? 'http'
          : null
  }
}

/** One key, sent one way; every other scheme needs more fields. */
export const SIMPLE_VAULT_SCHEMES = ['bearer', 'header', 'query'] as const

export function isSimpleVaultScheme(scheme: PelagoVaultAuthScheme): boolean {
  return SIMPLE_VAULT_SCHEMES.some((simple) => simple === scheme)
}

export function initialVaultServiceState(
  editing: PelagoCredentialVaultSummary | null
): VaultServiceState {
  const main = editing?.proxy?.mainCall
  const calls = editing?.standingCalls ?? []
  const isMain = (call: PelagoVaultStandingCall): boolean => Boolean(main && isSameVaultCall(call, main))
  const method = main?.method ?? 'GET'
  const url = editing?.proxy?.enabled ? vaultCallAddress(editing.url ?? '') : null
  const isUrlReachable =
    url !== null &&
    matchesVaultAllowedHost(new URL(url), editing?.proxy?.allowedHosts ?? [], editing?.proxy?.allowPrivateNetwork)
  return {
    address: main?.address ?? (isUrlReachable ? url : ''),
    method,
    isAddressTouched: editing === null,
    isAllowedForGood: calls.some(isMain),
    otherCalls: calls.filter((call) => !isMain(call)),
    howToUse: editing?.howToUse ?? '',
    sample: method === 'GET' ? '' : DEFAULT_POST_SAMPLE
  }
}

/** What to send as a sample once the address is used the other way. */
export function sampleForMethod(sample: string, method: PelagoVaultMainCall['method']): string {
  const isJson = /^\s*[[{]/.test(sample)
  return method === 'GET' ? (isJson ? '' : sample) : isJson ? sample : DEFAULT_POST_SAMPLE
}

/** The host of the address before makes room for the new one, so the key never stays bound to a website that was
 *  only typed on the way. Other hosts the owner listed stay. */
function hostsForAddress(
  hostsText: string,
  before: ServiceAddress | null,
  next: ServiceAddress | null,
  allowPrivateNetwork: boolean
): string {
  const rule = (host: string): string | null => normalizeVaultAllowedHostRule(host, { allowPrivateNetwork })
  const { valid, invalid } = parseVaultAllowedHostsWithInvalid(hostsText, { allowPrivateNetwork })
  const previous = before && rule(before.host)
  const wanted = next && rule(next.host)
  const kept = valid.filter((host) => host !== previous || host === wanted)
  const isCovered =
    !next || !wanted || matchesVaultAllowedHost(new URL(next.address), kept, allowPrivateNetwork)
  return [...kept, ...invalid, ...(isCovered ? [] : [wanted])].join(', ')
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/** What follows from a new address: the website the key may go to, and the base address. Without an address and
 *  without other websites, the entry is only kept, not used. */
export function followServiceAddress(input: {
  before: string
  next: string
  url: string
  proxy: VaultProxyFormState
}): { url: string; proxy: Partial<VaultProxyFormState> } {
  const { proxy, url } = input
  const read = (text: string): ServiceAddress | null =>
    readServiceAddress(text, proxy.allowPrivateNetwork)
  const next = read(input.next)
  const allowedHostsText = hostsForAddress(
    proxy.allowedHostsText,
    read(input.before),
    next,
    proxy.allowPrivateNetwork
  )
  return {
    url: !next || originOf(url) === next.origin ? url : next.origin,
    proxy: {
      proxyEnabled: input.next.trim() !== '' || allowedHostsText !== '',
      allowedHostsText
    }
  }
}

export type VaultServicePayload = {
  /** Undefined leaves an old entry as it is. */
  mainCall?: PelagoVaultMainCall | null
  standingCalls: PelagoVaultStandingCall[]
}

export function buildVaultServicePayload(
  state: VaultServiceState,
  allowPrivateNetwork: boolean
): VaultServicePayload {
  const read = readServiceAddress(state.address, allowPrivateNetwork)
  const mainCall = read && { method: state.method, address: read.address }
  const standingMethod = PELAGO_VAULT_STANDING_METHODS.find((method) => method === state.method)
  const main =
    state.isAllowedForGood && read && standingMethod
      ? [{ method: standingMethod, address: read.address }]
      : []
  return {
    ...(state.isAddressTouched ? { mainCall } : {}),
    standingCalls: [
      ...main,
      ...state.otherCalls.filter((call) => !main.some((own) => isSameVaultCall(call, own)))
    ]
  }
}

export function applyPresetToVaultServiceState(
  preset: VaultServicePreset,
  howToUse: string
): VaultServiceState {
  const method = preset.mainMethod
  return {
    address: preset.mainAddress,
    method,
    isAddressTouched: true,
    isAllowedForGood: preset.isQueryOnly === true,
    otherCalls: [],
    howToUse,
    sample: preset.probeBody ?? (method === 'GET' ? '' : DEFAULT_POST_SAMPLE),
    ...(preset.probeHeaders ? { sampleHeaders: preset.probeHeaders } : {})
  }
}
