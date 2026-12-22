// SSRF address guard for Model Fabric upstream URLs with Clash/Surge/sing-box/Loon FakeIP awareness.
import { BlockList, isIP } from 'node:net'
import {
  isExplicitLoopbackHost,
  isForbiddenHostLabel
} from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  hostAddresses,
  isPublicAddress,
  systemAddressLookup,
  type AddressLookup
} from '../bots/tool-oauth/oauth-endpoint-address'
import {
  bytesToIpv4,
  isAllZeroRange,
  isAwsImdsIpv6,
  parseIpv6Bytes,
  stripBracketsAndZone,
  unwrapEmbeddedIpv4
} from './model-fabric-ip-parsing'

export { parseIpv6Bytes } from './model-fabric-ip-parsing'

const FAKE_IP_V4 = new BlockList()
FAKE_IP_V4.addSubnet('198.18.0.0', 15, 'ipv4')

const LOOPBACK_V4 = new BlockList()
LOOPBACK_V4.addSubnet('127.0.0.0', 8, 'ipv4')

const PRIVATE_LAN_V4 = new BlockList()
PRIVATE_LAN_V4.addSubnet('10.0.0.0', 8, 'ipv4') // ztc-privacy-allow
PRIVATE_LAN_V4.addSubnet('172.16.0.0', 12, 'ipv4') // ztc-privacy-allow
PRIVATE_LAN_V4.addSubnet('192.168.0.0', 16, 'ipv4') // ztc-privacy-allow
PRIVATE_LAN_V4.addSubnet('100.64.0.0', 10, 'ipv4')

const ALWAYS_FORBIDDEN_V4 = new BlockList()
ALWAYS_FORBIDDEN_V4.addSubnet('0.0.0.0', 8, 'ipv4')
ALWAYS_FORBIDDEN_V4.addSubnet('100.100.100.200', 32, 'ipv4') // Alibaba Cloud ECS IMDS
ALWAYS_FORBIDDEN_V4.addSubnet('169.254.0.0', 16, 'ipv4') // AWS/GCP/Azure link-local IMDS
ALWAYS_FORBIDDEN_V4.addSubnet('224.0.0.0', 4, 'ipv4')
ALWAYS_FORBIDDEN_V4.addSubnet('240.0.0.0', 4, 'ipv4')

/** True for direct RFC 2544 `198.18.0.0/15` (used by Clash TUN, Surge, sing-box, Loon). */
export function isFakeIpAddress(address: string): boolean {
  const bare = stripBracketsAndZone(address)
  if (isIP(bare) === 4) {
    return FAKE_IP_V4.check(bare, 'ipv4')
  }
  const bytes = parseIpv6Bytes(bare)
  if (bytes && isAllZeroRange(bytes, 0, 10) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return FAKE_IP_V4.check(bytesToIpv4(bytes, 12), 'ipv4')
  }
  return false
}

/** True ONLY for known synthetic FakeIPv6 prefixes paired with a DNS `198.18.0.0/15` A record. */
export function isPairedFakeIpv6(address: string, allAnswers: readonly string[]): boolean {
  const b = parseIpv6Bytes(address)
  if (!b || isAwsImdsIpv6(b)) {
    return false
  }
  // Loon `fd27:712::/96` embeds the exact paired FakeIPv4 A answer in bytes 12..15.
  if (
    b[0] === 0xfd &&
    b[1] === 0x27 &&
    b[2] === 0x07 &&
    b[3] === 0x12 &&
    isAllZeroRange(b, 4, 12)
  ) {
    const embedded = bytesToIpv4(b, 12)
    return (
      FAKE_IP_V4.check(embedded, 'ipv4') &&
      allAnswers.some((other) => {
        const bare = stripBracketsAndZone(other)
        if (bare === embedded) {
          return true
        }
        const ob = parseIpv6Bytes(bare)
        return (
          ob !== null &&
          isAllZeroRange(ob, 0, 10) &&
          ob[10] === 0xff &&
          ob[11] === 0xff &&
          bytesToIpv4(ob, 12) === embedded
        )
      })
    )
  }
  // Mihomo/sing-box `fc00::/18`, Clash Verge Rev `fdfe:dcba:9876::/64`, RFC 5180 `2001:2::/48`.
  const isMihomoFake6 = b[0] === 0xfc && (b[1]! & 0xc0) === 0
  const isClashVergeFake6 =
    b[0] === 0xfd &&
    b[1] === 0xfe &&
    b[2] === 0xdc &&
    b[3] === 0xba &&
    b[4] === 0x98 &&
    b[5] === 0x76 &&
    b[6] === 0 &&
    b[7] === 0
  const isBench6 =
    b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0x02 && b[4] === 0 && b[5] === 0
  return (
    (isMihomoFake6 || isClashVergeFake6 || isBench6) && allAnswers.some((o) => isFakeIpAddress(o))
  )
}

type AddressClass = 'public' | 'fakeip' | 'fakeip6-paired' | 'loopback' | 'private' | 'forbidden'

function classifyAddress(
  address: string,
  allAnswers: readonly string[],
  allowFakeIp: boolean
): AddressClass {
  const bare = stripBracketsAndZone(address)
  const version = isIP(bare)
  if (version === 4) {
    if (ALWAYS_FORBIDDEN_V4.check(bare, 'ipv4')) {
      return 'forbidden'
    }
    if (LOOPBACK_V4.check(bare, 'ipv4')) {
      return 'loopback'
    }
    if (FAKE_IP_V4.check(bare, 'ipv4')) {
      return allowFakeIp ? 'fakeip' : 'forbidden'
    }
    if (PRIVATE_LAN_V4.check(bare, 'ipv4')) {
      return 'private'
    }
    return isPublicAddress(bare) ? 'public' : 'forbidden'
  }
  if (version !== 6) {
    return 'forbidden'
  }
  const b = parseIpv6Bytes(bare)
  if (!b) {
    return 'forbidden'
  }
  if (isAllZeroRange(b, 0, 15)) {
    return b[15] === 1 ? 'loopback' : 'forbidden'
  }
  if (
    isAwsImdsIpv6(b) ||
    (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) ||
    (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && (b[3]! & 0xf0) === 0x10) ||
    (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && (b[3]! & 0xf0) === 0x20) ||
    (b[0] === 0xfe && (b[1]! & 0xc0) === 0x80) ||
    (b[0] === 0xfe && (b[1]! & 0xc0) === 0xc0) ||
    b[0] === 0xff ||
    isAllZeroRange(b, 0, 12)
  ) {
    return 'forbidden'
  }
  const embedded = unwrapEmbeddedIpv4(b)
  if (embedded) {
    return classifyAddress(embedded.ip, allAnswers, allowFakeIp && embedded.mapped)
  }
  if (allowFakeIp && isPairedFakeIpv6(bare, allAnswers)) {
    return 'fakeip6-paired'
  }
  // RFC 5180 benchmarking `2001:2::/48` is non-public unless explicitly paired as FakeIPv6 above.
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0x02 && b[4] === 0 && b[5] === 0) {
    return 'forbidden'
  }
  if ((b[0]! & 0xfe) === 0xfc) {
    return 'private'
  }
  return isPublicAddress(bare) ? 'public' : 'forbidden'
}

export class ModelFabricAddressBlockedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ModelFabricAddressBlockedError'
  }
}

export type CheckedUpstreamUrl = {
  url: URL
  resolvedAddresses: readonly string[]
  /** Excludes synthetic paired FakeIPv6 records so callers dial the validated IPv4 FakeIP answer. */
  dialableAddresses: readonly string[]
  usedFakeIp: boolean
  isLoopback: boolean
}

/**
 * Fast DNS-free syntactic & IP-literal SSRF precheck for upstream URLs.
 * Allows proxy mode to enforce scheme, credential, forbidden-hostname, and literal IP
 * (IMDS / private LAN / loopback) blocks without running a local OS DNS lookup that would
 * be broken by regional DNS pollution or corporate intranet DNS isolation.
 */
export function assertUpstreamUrlSyntacticallyAllowed(
  rawUrl: string,
  options: { allowPrivateNetwork?: boolean } = {}
): { url: URL; isLoopback: boolean } {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new ModelFabricAddressBlockedError('Upstream URL is malformed.')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ModelFabricAddressBlockedError(`Unsupported URL scheme: ${url.protocol}`)
  }
  if (url.username || url.password) {
    throw new ModelFabricAddressBlockedError('Upstream URL must not contain embedded credentials.')
  }
  if (isForbiddenHostLabel(url.hostname)) {
    throw new ModelFabricAddressBlockedError(`Blocked upstream hostname: ${url.hostname}`)
  }
  if (isExplicitLoopbackHost(url.hostname)) {
    return { url, isLoopback: true }
  }
  const bare = stripBracketsAndZone(url.hostname)
  if (isIP(bare) !== 0) {
    const kind = classifyAddress(bare, [bare], false)
    if (kind === 'forbidden') {
      throw new ModelFabricAddressBlockedError(
        `Upstream host ${url.hostname} resolves to a blocked address range.`
      )
    }
    if (kind === 'loopback') {
      throw new ModelFabricAddressBlockedError(
        `Public upstream host ${url.hostname} resolved to loopback (blocked DNS rebinding).`
      )
    }
    if (kind === 'private' && !options.allowPrivateNetwork) {
      throw new ModelFabricAddressBlockedError(
        `Upstream host ${url.hostname} resolves to a private LAN address (enable private network access to allow).`
      )
    }
  }
  return { url, isLoopback: false }
}

/** Validates an upstream provider URL against SSRF, cloud IMDS, and DNS-rebinding attacks. */
export async function assertUpstreamUrlAllowed(
  rawUrl: string,
  options: { allowPrivateNetwork?: boolean; resolve?: AddressLookup } = {}
): Promise<CheckedUpstreamUrl> {
  const { url, isLoopback } = assertUpstreamUrlSyntacticallyAllowed(rawUrl, options)
  if (isLoopback) {
    const bare = stripBracketsAndZone(url.hostname)
    return {
      url,
      resolvedAddresses: [bare],
      dialableAddresses: [bare],
      usedFakeIp: false,
      isLoopback: true
    }
  }

  const fromDnsLookup = isIP(stripBracketsAndZone(url.hostname)) === 0
  const answers = await hostAddresses(url, options.resolve ?? systemAddressLookup)
  if (answers.length === 0) {
    throw new ModelFabricAddressBlockedError(`DNS returned no addresses for ${url.hostname}.`)
  }

  let usedFakeIp = false
  const dialable: string[] = []
  for (const answer of answers) {
    const kind = classifyAddress(answer, answers, fromDnsLookup)
    if (kind === 'forbidden') {
      throw new ModelFabricAddressBlockedError(
        `Upstream host ${url.hostname} resolves to a blocked address range.`
      )
    }
    if (kind === 'loopback') {
      throw new ModelFabricAddressBlockedError(
        `Public upstream host ${url.hostname} resolved to loopback (blocked DNS rebinding).`
      )
    }
    if (kind === 'private' && !options.allowPrivateNetwork) {
      throw new ModelFabricAddressBlockedError(
        `Upstream host ${url.hostname} resolves to a private LAN address (enable private network access to allow).`
      )
    }
    if (kind === 'fakeip') {
      usedFakeIp = true
      dialable.push(answer)
    } else if (kind === 'fakeip6-paired') {
      usedFakeIp = true
    } else {
      dialable.push(answer)
    }
  }
  if (dialable.length === 0) {
    throw new ModelFabricAddressBlockedError(`No dialable addresses for ${url.hostname}.`)
  }
  return {
    url,
    resolvedAddresses: answers,
    dialableAddresses: dialable,
    usedFakeIp,
    isLoopback: false
  }
}
