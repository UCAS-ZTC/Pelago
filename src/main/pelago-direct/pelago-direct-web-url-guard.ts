// DNS-free syntactic SSRF guard, outbound secret check, MIME filter, and charset decoder for web tools.
import { BlockList, isIP } from 'node:net'
import iconv from 'iconv-lite'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import {
  isExplicitLoopbackHost,
  isForbiddenHostLabel,
  scrubUrlSecrets
} from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  evaluateWebDomainPolicy,
  type PelagoWebAccessPolicy
} from '../../shared/ztc-bots/pelago-web-access-policy'
import { assertUpstreamUrlSyntacticallyAllowed } from '../model-fabric/model-fabric-address-guard'
import {
  isAllZeroRange,
  parseIpv6Bytes,
  stripBracketsAndZone,
  unwrapEmbeddedIpv4
} from '../model-fabric/model-fabric-ip-parsing'

const PRIVATE_SUFFIXES = [
  '.local',
  '.localdomain',
  '.internal',
  '.home.arpa',
  '.lan',
  '.intranet',
  '.corp',
  '.nip.io',
  '.sslip.io',
  '.xip.io',
  '.localtest.me',
  '.lvh.me',
  '.vcap.me'
]
const ALLOWED_WEB_PORTS = new Set([80, 443, 8080, 8443])
const LOOPBACK_V4 = new BlockList()
LOOPBACK_V4.addSubnet('127.0.0.0', 8, 'ipv4')

const EXTRA_SECRET_PATTERNS = [
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\bya29\.[0-9A-Za-z_-]{20,}\b/,
  /\beyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\b/,
  /\bsk-[A-Za-z0-9_-]{10,}\b/,
  /\b(?:Bearer|Basic|ApiKey|Token)\s+[A-Za-z0-9._+/=-]{8,}/i
]

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

export function isLoopbackIp(address: string): boolean {
  const bare = stripBracketsAndZone(address).toLowerCase()
  const version = isIP(bare)
  if (version === 4) {
    return LOOPBACK_V4.check(bare, 'ipv4')
  }
  if (version !== 6) {
    return false
  }
  const b = parseIpv6Bytes(bare)
  if (!b) {
    return false
  }
  if (isAllZeroRange(b, 0, 15) && b[15] === 1) {
    return true
  }
  const embedded = unwrapEmbeddedIpv4(b)
  return embedded ? LOOPBACK_V4.check(embedded.ip, 'ipv4') : false
}

function collectDecodedViews(text: string): string[] {
  const views = new Set<string>([text])
  let cur = text
  for (let i = 0; i < 3; i += 1) {
    const plusSpace = cur.replace(/\+/g, ' ')
    views.add(plusSpace)
    let decoded = cur
    try {
      decoded = decodeURIComponent(cur)
    } catch {
      try {
        decoded = decodeURIComponent(plusSpace)
      } catch {
        break
      }
    }
    views.add(decoded)
    views.add(decoded.replace(/\+/g, ' '))
    if (decoded === cur) {
      break
    }
    cur = decoded
  }
  return [...views]
}

export function containsOutboundSecret(text: string, vaultSecrets: readonly string[] = []): boolean {
  if (!text) {
    return false
  }
  const views = collectDecodedViews(text)
  for (const view of views) {
    if (redactSecretLike(view) !== view || scrubUrlSecrets(view) !== view) {
      return true
    }
    if (EXTRA_SECRET_PATTERNS.some((re) => re.test(view))) {
      return true
    }
  }
  const lowerViews = views.map((v) => v.toLowerCase())
  for (const rawSecret of vaultSecrets) {
    const secret = rawSecret.trim()
    if (secret.length < 6) {
      continue
    }
    const lowerSecret = secret.toLowerCase()
    const encodedLower = encodeURIComponent(secret).toLowerCase()
    if (lowerViews.some((v) => v.includes(lowerSecret) || v.includes(encodedLower))) {
      return true
    }
  }
  return false
}

/** Strict DNS-free public URL guard: blocks non-http(s), loopback, private/IMDS/6to4 literals, local/rebinding suffixes, non-web ports & secrets. */
export function assertPublicWebUrlSyntactic(
  rawUrl: string,
  options: {
    domainPolicy?: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
    enforceDomainPolicy?: boolean
    vaultSecrets?: readonly string[]
  } = {}
): URL {
  const trimmed = rawUrl.trim()
  if (!trimmed || hasControlChar(trimmed)) {
    throw new Error('Invalid web URL.')
  }
  if (containsOutboundSecret(trimmed, options.vaultSecrets)) {
    throw new Error(
      'Refusing outbound web request because the URL appears to contain secret material.'
    )
  }
  const { url, isLoopback } = assertUpstreamUrlSyntacticallyAllowed(trimmed, {
    allowPrivateNetwork: false
  })
  if (url.port) {
    const portNum = Number.parseInt(url.port, 10)
    if (!ALLOWED_WEB_PORTS.has(portNum)) {
      throw new Error(`Web access blocked for non-standard port "${url.port}".`)
    }
  }
  const bareHost = stripBracketsAndZone(url.hostname).toLowerCase().replace(/\.+$/, '')
  const v6Bytes = isIP(bareHost) === 6 ? parseIpv6Bytes(bareHost) : null
  const isDeprecated6to4 = Boolean(v6Bytes && v6Bytes[0] === 0x20 && v6Bytes[1] === 0x02)
  if (
    !bareHost ||
    isLoopback ||
    isDeprecated6to4 ||
    isExplicitLoopbackHost(bareHost) ||
    isLoopbackIp(bareHost) ||
    isForbiddenHostLabel(bareHost) ||
    PRIVATE_SUFFIXES.some((suffix) => bareHost.endsWith(suffix))
  ) {
    throw new Error(`Web access blocked for local/private host "${bareHost || url.hostname}".`)
  }
  if (isIP(bareHost) === 0 && !bareHost.includes('.')) {
    throw new Error(`Web access blocked for single-label intranet host "${bareHost}".`)
  }
  if (options.enforceDomainPolicy !== false && options.domainPolicy) {
    const verdict = evaluateWebDomainPolicy(bareHost, options.domainPolicy)
    if (!verdict.allowed) {
      throw new Error(verdict.reason)
    }
  }
  return url
}

export function isSupportedTextContentType(contentType: string): boolean {
  const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (!mime) {
    return true
  }
  return (
    mime.startsWith('text/') ||
    mime === 'application/xhtml+xml' ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/rss+xml' ||
    mime === 'application/atom+xml' ||
    mime.endsWith('+json') ||
    mime.endsWith('+xml')
  )
}

function trimTrailingIncompleteUtf8(bytes: Uint8Array): Uint8Array {
  if (bytes.byteLength === 0) {
    return bytes
  }
  // Inspect up to the last 3 bytes for an unfinished UTF-8 multi-byte sequence so byte-cap slicing never appends U+FFFD.
  let idx = bytes.byteLength - 1
  let continuations = 0
  while (idx >= 0 && continuations < 3 && (bytes[idx]! & 0xc0) === 0x80) {
    idx -= 1
    continuations += 1
  }
  if (idx < 0) {
    return bytes
  }
  const lead = bytes[idx]!
  const expected =
    (lead & 0x80) === 0
      ? 1
      : (lead & 0xe0) === 0xc0
        ? 2
        : (lead & 0xf0) === 0xe0
          ? 3
          : (lead & 0xf8) === 0xf0
            ? 4
            : 1
  const actual = bytes.byteLength - idx
  return actual < expected ? bytes.subarray(0, idx) : bytes
}

export function detectCharsetAndDecode(
  bytes: Uint8Array,
  contentType: string,
  options: { trimmedAtByteCap?: boolean } = {}
): { charset: string; text: string } {
  const headerMatch = /charset\s*=\s*["']?([a-z0-9._-]+)/i.exec(contentType)
  let charset = headerMatch?.[1]?.toLowerCase() ?? ''
  if (!charset && (!contentType || /html|xml/i.test(contentType))) {
    const headLatin = Buffer.from(bytes.subarray(0, 8192)).toString('latin1')
    const metaMatch =
      /<meta[^>]{0,300}charset\s*=\s*["']?\s*([a-z0-9._-]+)/i.exec(headLatin) ??
      /<meta[^>]{0,300}content\s*=\s*["'][^"']{0,200}charset=([a-z0-9._-]+)/i.exec(headLatin) ??
      /<\?xml[^>]{0,200}encoding\s*=\s*["']([a-z0-9._-]+)["']/i.exec(headLatin)
    charset = metaMatch?.[1]?.toLowerCase() ?? ''
  }
  if (!charset || charset === 'utf-8' || charset === 'utf8') {
    const safeBytes = options.trimmedAtByteCap ? trimTrailingIncompleteUtf8(bytes) : bytes
    return { charset: 'utf-8', text: new TextDecoder('utf-8', { fatal: false }).decode(safeBytes) }
  }
  if (iconv.encodingExists(charset)) {
    return { charset, text: iconv.decode(Buffer.from(bytes), charset) }
  }
  const safeBytes = options.trimmedAtByteCap ? trimTrailingIncompleteUtf8(bytes) : bytes
  return { charset: 'utf-8', text: new TextDecoder('utf-8', { fatal: false }).decode(safeBytes) }
}
