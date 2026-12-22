// Shared contracts, hardened SearXNG URL validation, and RPC schemas for Pelago Controlled Web Search.
import * as z from 'zod'
import type { SecretAtRestProtection } from '../secure-storage/secret-at-rest-protection'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PELAGO_WEB_SEARCH_API_PROVIDERS = [
  'brave',
  'tavily',
  'exa',
  'serper',
  'bocha',
  'searxng'
] as const
export type PelagoWebSearchApiProviderId = (typeof PELAGO_WEB_SEARCH_API_PROVIDERS)[number]

export const PELAGO_WEB_SEARCH_PROVIDERS = ['auto', ...PELAGO_WEB_SEARCH_API_PROVIDERS] as const
export type PelagoWebSearchProviderId = (typeof PELAGO_WEB_SEARCH_PROVIDERS)[number]

export type PelagoWebSearchProviderKeyMeta = {
  hasKey: boolean
  keyTail?: string
}

export type PelagoWebSearchConfigSnapshot = {
  provider: PelagoWebSearchProviderId
  searxngBaseUrl: string | null
  providers: Record<PelagoWebSearchApiProviderId, PelagoWebSearchProviderKeyMeta>
  protection: SecretAtRestProtection | null
}

export type PelagoWebSearchTestResult = {
  ok: boolean
  provider: string
  resultCount: number
  latencyMs: number
  sampleTitle?: string
  sampleUrl?: string
  error?: string
}

export type SearxngUrlErrorCode =
  | 'too_long'
  | 'invalid_url'
  | 'invalid_protocol'
  | 'embedded_credentials'
  | 'query_or_hash'
  | 'blocked_host'

const IMDS_BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  '100.100.100.200',
  'fd00:ec2::254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata',
  '0.0.0.0',
  '::'
])

function hasControlChars(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

function isForbiddenIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if (a === 0 || a === 169 && b === 254) {
    return true
  }
  if (a === 100 && b === 100 && c === 100 && d === 200) {
    return true
  }
  return a >= 224
}

function parsePureIpv4(host: string): [number, number, number, number] | null {
  const parts = host.split('.')
  if (parts.length !== 4) {
    return null
  }
  const nums: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) {
      return null
    }
    const n = Number(part)
    if (n < 0 || n > 255) {
      return null
    }
    nums.push(n)
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!]
}

function isForbiddenIpv6Literal(host: string): boolean {
  if (!host.includes(':')) {
    return false
  }
  const bare = host.split('%', 1)[0]!.toLowerCase()
  // Block unspecified ::, link-local fe80::/10, multicast ff00::/8, AWS IPv6 IMDS fd00:ec2::254,
  // and IPv4-mapped/SIIT/NAT64/6to4 wrappings of 169.254.0.0/16, 100.100.100.200, 0.0.0.0/8, multicast.
  if (
    bare === '::' ||
    /^0(?::0){1,7}$/.test(bare) ||
    /^fe[89ab][0-9a-f]:/.test(bare) ||
    bare.startsWith('ff') ||
    bare === 'fd00:ec2::254' ||
    bare.includes(':a9fe:') ||
    bare.includes(':6464:64c8') ||
    bare.startsWith('2002:') ||
    bare.startsWith('64:ff9b:')
  ) {
    return true
  }
  const v4Tail = /:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(bare)
  if (v4Tail) {
    const octets = parsePureIpv4(v4Tail[1]!)
    if (octets && isForbiddenIpv4Octets(...octets)) {
      return true
    }
  }
  const mappedHex = /^::ffff:(?:0:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(bare)
  if (mappedHex) {
    const hi = Number.parseInt(mappedHex[1]!, 16)
    const lo = Number.parseInt(mappedHex[2]!, 16)
    return isForbiddenIpv4Octets((hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff)
  }
  return false
}

/** Validates an owner-configured SearXNG base URL (allows self-hosted localhost/LAN, blocks IMDS/wildcard/IPv6-mapped IMDS). */
export function normalizeSearxngBaseUrl(raw: string | null | undefined): {
  url: string | null
  error?: string
  errorCode?: SearxngUrlErrorCode
} {
  if (raw === null || raw === undefined) {
    return { url: null }
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return { url: null }
  }
  if (trimmed.length > 512 || hasControlChars(trimmed)) {
    return {
      url: null,
      errorCode: 'too_long',
      error: 'SearXNG URL contains invalid control characters or exceeds 512 chars.'
    }
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return {
      url: null,
      errorCode: 'invalid_url',
      error: 'SearXNG URL must be a valid http:// or https:// URL.'
    }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      url: null,
      errorCode: 'invalid_protocol',
      error: 'SearXNG URL must use http:// or https://.'
    }
  }
  if (parsed.username || parsed.password) {
    return {
      url: null,
      errorCode: 'embedded_credentials',
      error: 'SearXNG URL must not include embedded credentials; use the API key field.'
    }
  }
  if (parsed.search || parsed.hash) {
    return {
      url: null,
      errorCode: 'query_or_hash',
      error: 'SearXNG base URL must not contain query parameters or fragments.'
    }
  }
  const bareHost = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '')
  const v4 = parsePureIpv4(bareHost)
  if (
    !bareHost ||
    IMDS_BLOCKED_HOSTS.has(bareHost) ||
    bareHost.endsWith('.localhost') ||
    (v4 !== null && isForbiddenIpv4Octets(...v4)) ||
    isForbiddenIpv6Literal(bareHost)
  ) {
    return {
      url: null,
      errorCode: 'blocked_host',
      error: `SearXNG host "${bareHost || parsed.hostname}" is blocked for security.`
    }
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/, '')
  return { url: `${parsed.origin}${normalizedPath}` }
}

/** Validates an optional Web Search API key before encryption. */
export function validateWebSearchApiKey(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length < 6 || trimmed.length > 512) {
    throw new Error('Search API key must be between 6 and 512 characters.')
  }
  if (hasControlChars(trimmed) || /\s/.test(trimmed)) {
    throw new Error('Search API key must not contain whitespace or control characters.')
  }
  return trimmed
}

/** Returns a safe 4-char tail preview for keys longer than 8 chars (aligned with Model Routing Center). */
export function maskWebSearchKeyTail(secret: string | null | undefined): string | undefined {
  if (!secret) {
    return undefined
  }
  const trimmed = secret.trim()
  if (trimmed.length <= 8) {
    return undefined
  }
  return trimmed.slice(-4)
}

export const PelagoWebSearchGetConfigParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoWebSearchSaveConfigParams = lazyZodSchema(() =>
  z.strictObject({
    provider: z.enum(PELAGO_WEB_SEARCH_PROVIDERS).optional(),
    searxngBaseUrl: z.string().max(512).nullable().optional(),
    keyProvider: z.enum(PELAGO_WEB_SEARCH_API_PROVIDERS).optional(),
    apiKey: z.string().max(512).optional(),
    clearKey: z.boolean().optional()
  })
)

export const PelagoWebSearchTestParams = lazyZodSchema(() =>
  z.strictObject({
    provider: z.enum(PELAGO_WEB_SEARCH_PROVIDERS).optional(),
    query: z.string().min(1).max(200).optional(),
    searxngBaseUrl: z.string().max(512).nullable().optional(),
    apiKey: z.string().max(512).optional()
  })
)

export type PelagoWebSearchSaveConfigInput = z.infer<typeof PelagoWebSearchSaveConfigParams>
export type PelagoWebSearchTestInput = z.infer<typeof PelagoWebSearchTestParams>
