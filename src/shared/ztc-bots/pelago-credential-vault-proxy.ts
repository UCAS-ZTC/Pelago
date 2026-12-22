// Shared schemas, alias/reference helpers, and strict host-binding rules for Controlled Vault Execution Proxy (P3-2).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PELAGO_VAULT_AUTH_SCHEMES = ['bearer', 'header', 'basic', 'query'] as const
export type PelagoVaultAuthScheme = (typeof PELAGO_VAULT_AUTH_SCHEMES)[number]
export const PELAGO_VAULT_SECRET_SLOTS = ['secretValue', 'secondarySecret'] as const
export type PelagoVaultSecretSlot = (typeof PELAGO_VAULT_SECRET_SLOTS)[number]
export const PELAGO_VAULT_HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export type PelagoVaultHttpMethod = (typeof PELAGO_VAULT_HTTP_METHODS)[number]
export const PELAGO_VAULT_ALIAS_PATTERN = /^[a-z0-9][a-z0-9_-]{0,47}$/
export const PELAGO_VAULT_MAX_ALLOWED_HOSTS = 20

const FORBIDDEN_INJECTION_HEADERS = new Set([
  'host', 'cookie', 'proxy-authorization', 'content-length', 'transfer-encoding', 'connection', 'upgrade',
  'x-http-method-override', 'x-method-override', 'x-http-method', 'x-forwarded-host', 'forwarded'
])
const SAFE_HEADER_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/
const SAFE_QUERY_PARAM_RE = /^[a-zA-Z0-9_.-]{1,64}$/
const VALID_DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const VAULT_REF_RE = /\$\{vault:([a-zA-Z0-9][a-zA-Z0-9_-]{0,63})(?::(secret|secondary|login))?\}/g

export type PelagoVaultProxyConfig = {
  enabled: boolean; allowedHosts: string[]; authScheme: PelagoVaultAuthScheme
  headerName: string | null; secretSlot: PelagoVaultSecretSlot
  allowWriteMethods: boolean; allowPrivateNetwork: boolean
}
export type PelagoVaultProxyInput = {
  enabled?: boolean; allowedHosts?: readonly string[]; authScheme?: PelagoVaultAuthScheme
  headerName?: string | null; secretSlot?: PelagoVaultSecretSlot
  allowWriteMethods?: boolean; allowPrivateNetwork?: boolean
}
export type ParsedVaultRefToken = {
  raw: string; entryRef: string; slot: 'secretValue' | 'secondarySecret' | 'loginIdentifier'
}

export const PelagoVaultAliasSchema = lazyZodSchema(() =>
  z.string().trim().toLowerCase().regex(
    PELAGO_VAULT_ALIAS_PATTERN,
    'Alias must use lowercase letters, digits, hyphens, or underscores (max 48 chars).'
  )
)

export function isValidVaultAuthHeaderName(raw: string): boolean {
  const trimmed = raw.trim()
  return SAFE_HEADER_NAME_RE.test(trimmed) && !FORBIDDEN_INJECTION_HEADERS.has(trimmed.toLowerCase())
}

export function isValidVaultQueryParamName(raw: string): boolean {
  return SAFE_QUERY_PARAM_RE.test(raw.trim())
}

function isForbiddenIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) { return true }
  const [a, b] = parts as [number, number, number, number]
  return a === 0 || (a === 169 && b === 254) || (a >= 224) || ip === '100.100.100.200'
}

function isForbiddenIpv6(bracketed: string): boolean {
  const inner = bracketed.slice(1, -1).toLowerCase()
  if (!inner || inner.includes('%')) { return true }
  // Canonical URL hostname expands embedded IPv4 (e.g. ::ffff:a9fe:a9fe or ::ffff:6464:64c8)
  if (inner === '::' || inner.startsWith('fe8') || inner.startsWith('fe9') || inner.startsWith('fea') || inner.startsWith('feb') || inner.startsWith('ff')) {
    return true
  }
  if (inner === 'fd00:ec2::254') { return true }
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(inner)
  if (mapped) {
    const hi = Number.parseInt(mapped[1]!, 16)
    const lo = Number.parseInt(mapped[2]!, 16)
    const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
    return isForbiddenIpv4(ipv4)
  }
  return false
}

export function isPrivateOrLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.+$/, '')
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.ts.net') || h.endsWith('.home.arpa')) {
    return true
  }
  if (h.startsWith('[') && h.endsWith(']')) {
    const inner = h.slice(1, -1)
    return inner === '::1' || inner.startsWith('fc') || inner.startsWith('fd') || inner.startsWith('::ffff:7f') || inner.startsWith('::ffff:a') || inner.startsWith('::ffff:c0a8')
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split('.').map((p) => Number.parseInt(p, 10)) as [number, number]
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  return false
}

/** Normalizes a single allowed-host rule (`api.github.com`, `*.linear.app`, or `127.0.0.1:8080` when private opt-in). */
export function normalizeVaultAllowedHostRule(
  raw: string,
  options: { allowPrivateNetwork?: boolean } = {}
): string | null {
  let value = raw.trim().toLowerCase()
  if (!value || value.length > 255 || /[\p{Cc}\s]/u.test(value)) { return null }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      const parsed = new URL(value)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') { return null }
      value = parsed.port ? `${parsed.hostname.toLowerCase()}:${parsed.port}` : parsed.hostname.toLowerCase()
    } catch { return null }
  }
  value = value.split(/[/?#]/, 1)[0] ?? ''
  let hostPart = value
  let portPart = ''
  if (value.startsWith('[')) {
    const closeIdx = value.indexOf(']')
    if (closeIdx === -1) { return null }
    hostPart = value.slice(0, closeIdx + 1)
    const rest = value.slice(closeIdx + 1)
    if (rest.startsWith(':')) { portPart = rest.slice(1) }
    else if (rest.length > 0) { return null }
  } else {
    const lastColon = value.lastIndexOf(':')
    if (lastColon !== -1 && value.indexOf(':') === lastColon) {
      hostPart = value.slice(0, lastColon)
      portPart = value.slice(lastColon + 1)
    }
  }
  if (portPart) {
    if (!/^\d{1,5}$/.test(portPart)) { return null }
    const portNum = Number.parseInt(portPart, 10)
    if (portNum < 1 || portNum > 65535) { return null }
  }
  const wildcard = hostPart.startsWith('*.')
  let bare = (wildcard ? hostPart.slice(2) : hostPart).replace(/\.+$/, '')
  if (!bare) { return null }
  // Canonicalize IPv4/IPv6/IDNA via WHATWG URL parser so octal/hex IPv4 & unexpanded IPv6 are normalized.
  try {
    const parsedHost = new URL(`http://${bare}`).hostname.toLowerCase().replace(/\.+$/, '')
    if (!parsedHost) { return null }
    bare = parsedHost
  } catch { return null }
  const isIpv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(bare)
  const isBracketIpv6 = bare.startsWith('[') && bare.endsWith(']')
  if (isIpv4 || isBracketIpv6 || bare === 'localhost') {
    if (wildcard || !options.allowPrivateNetwork) { return null }
    if ((isIpv4 && isForbiddenIpv4(bare)) || (isBracketIpv6 && isForbiddenIpv6(bare))) { return null }
    // Loopback targets MUST bind an explicit port so ephemeral internal control-plane ports are never wildcard-matched.
    const isLoopbackLiteral = bare === 'localhost' || bare.startsWith('127.') || bare === '[::1]'
    if (isLoopbackLiteral && !portPart) { return null }
    return portPart ? `${bare}:${portPart}` : bare
  }
  const labels = bare.split('.')
  if (labels.length < 2 || labels.some((l) => !VALID_DOMAIN_LABEL_RE.test(l))) { return null }
  if (
    bare === 'metadata.google.internal' ||
    bare === 'metadata.goog' ||
    (!options.allowPrivateNetwork && isPrivateOrLoopbackHostname(bare))
  ) {
    return null
  }
  const canonicalHost = wildcard ? `*.${bare}` : bare
  return portPart ? `${canonicalHost}:${portPart}` : canonicalHost
}

export function parseVaultAllowedHostsWithInvalid(
  raw: string,
  options: { allowPrivateNetwork?: boolean } = {}
): { valid: string[]; invalid: string[]; overflowed: number } {
  const tokens = raw.split(/[\s,;]+/).map((t) => t.trim()).filter(Boolean)
  const valid: string[] = []
  const seen = new Set<string>()
  const invalid: string[] = []
  let overflowed = 0
  for (const tok of tokens) {
    const norm = normalizeVaultAllowedHostRule(tok, options)
    if (!norm) { invalid.push(tok) }
    else if (!seen.has(norm)) {
      if (valid.length < PELAGO_VAULT_MAX_ALLOWED_HOSTS) { seen.add(norm); valid.push(norm) }
      else { overflowed += 1 }
    }
  }
  return { valid, invalid, overflowed }
}

export function normalizeVaultProxyConfig(
  input: PelagoVaultProxyInput | null | undefined,
  prev?: PelagoVaultProxyConfig | null
): PelagoVaultProxyConfig | null {
  if (input === null) { return null }
  if (input === undefined) { return prev ?? null }
  const enabled = input.enabled ?? prev?.enabled ?? false
  // Turning proxy off clears ghost allowedHosts/allowPrivateNetwork/headerName cleanly.
  if (!enabled) { return null }
  const allowPrivateNetwork = input.allowPrivateNetwork ?? prev?.allowPrivateNetwork ?? false
  const authScheme = input.authScheme ?? prev?.authScheme ?? 'bearer'
  const secretSlot = input.secretSlot ?? prev?.secretSlot ?? 'secretValue'
  const allowWriteMethods = input.allowWriteMethods ?? prev?.allowWriteMethods ?? false
  const rawHeader = input.headerName !== undefined ? input.headerName : (prev?.headerName ?? null)
  const trimmedHeader = rawHeader?.trim() || null
  if (authScheme === 'header') {
    if (!trimmedHeader || !isValidVaultAuthHeaderName(trimmedHeader)) {
      throw new Error(`Invalid custom auth header name: "${trimmedHeader ?? ''}".`)
    }
  } else if (authScheme === 'query') {
    if (!trimmedHeader || !isValidVaultQueryParamName(trimmedHeader)) {
      throw new Error(`Invalid auth query parameter name: "${trimmedHeader ?? ''}".`)
    }
  }
  const rawHosts = input.allowedHosts ?? prev?.allowedHosts ?? []
  const seen = new Set<string>()
  const allowedHosts: string[] = []
  for (const entry of rawHosts) {
    const norm = normalizeVaultAllowedHostRule(entry, { allowPrivateNetwork })
    if (norm && !seen.has(norm) && allowedHosts.length < PELAGO_VAULT_MAX_ALLOWED_HOSTS) {
      seen.add(norm)
      allowedHosts.push(norm)
    }
  }
  if (allowedHosts.length === 0) {
    throw new Error('Controlled execution proxy requires at least one valid allowed host.')
  }
  return {
    enabled: true, allowedHosts, authScheme,
    headerName: authScheme === 'header' || authScheme === 'query' ? trimmedHeader : null,
    secretSlot, allowWriteMethods, allowPrivateNetwork
  }
}

export const PelagoVaultProxyConfigSchema = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    allowedHosts: z.array(z.string().trim().min(1).max(255)).max(PELAGO_VAULT_MAX_ALLOWED_HOSTS).optional(),
    authScheme: z.enum(PELAGO_VAULT_AUTH_SCHEMES).optional(),
    headerName: z.string().trim().max(64).nullable().optional(),
    secretSlot: z.enum(PELAGO_VAULT_SECRET_SLOTS).optional(),
    allowWriteMethods: z.boolean().optional(),
    allowPrivateNetwork: z.boolean().optional()
  })
)

/** Matches a parsed target URL against normalized `allowedHosts` rules (strict HTTPS + 443 for public targets). */
export function matchesVaultAllowedHost(
  targetUrl: URL,
  allowedHosts: readonly string[],
  allowPrivateNetwork = false
): boolean {
  if (allowedHosts.length === 0) { return false }
  const targetHost = targetUrl.hostname.toLowerCase().replace(/\.+$/, '')
  const targetPort = targetUrl.port || (targetUrl.protocol === 'https:' ? '443' : '80')
  const targetIsPrivate = isPrivateOrLoopbackHostname(targetHost)
  if (!allowPrivateNetwork && targetUrl.protocol !== 'https:') { return false }
  if (allowPrivateNetwork && !targetIsPrivate && targetUrl.protocol !== 'https:') { return false }
  for (const rawRule of allowedHosts) {
    const norm = normalizeVaultAllowedHostRule(rawRule, { allowPrivateNetwork })
    if (!norm) { continue }
    let ruleHost = norm
    let rulePort = ''
    if (norm.startsWith('[')) {
      const idx = norm.indexOf(']')
      ruleHost = norm.slice(0, idx + 1)
      rulePort = norm.slice(idx + 1).replace(/^:/, '')
    } else if (norm.includes(':')) {
      const idx = norm.lastIndexOf(':')
      ruleHost = norm.slice(0, idx)
      rulePort = norm.slice(idx + 1)
    }
    if (rulePort) {
      if (rulePort !== targetPort) { continue }
    } else if (!targetIsPrivate && targetPort !== '443') {
      continue
    }
    if (ruleHost.startsWith('*.')) {
      const suffix = ruleHost.slice(2)
      if (targetHost.endsWith(`.${suffix}`) && targetHost.length > suffix.length + 1) { return true }
    } else if (targetHost === ruleHost) {
      return true
    }
  }
  return false
}

export function formatVaultRef(aliasOrId: string, slot?: 'secret' | 'secondary' | 'login'): string {
  return slot && slot !== 'secret' ? `\${vault:${aliasOrId}:${slot}}` : `\${vault:${aliasOrId}}`
}

export function parseVaultRefTokens(text: string): ParsedVaultRefToken[] {
  if (!text || !text.includes('${vault:')) { return [] }
  const out: ParsedVaultRefToken[] = []
  VAULT_REF_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = VAULT_REF_RE.exec(text)) !== null) {
    const rawSlot = m[2]
    const slot =
      rawSlot === 'secondary' ? 'secondarySecret' : rawSlot === 'login' ? 'loginIdentifier' : 'secretValue'
    out.push({ raw: m[0], entryRef: m[1]!, slot })
  }
  return out
}

export function hasVaultRefToken(text: string | undefined): boolean {
  return Boolean(text && parseVaultRefTokens(text).length > 0)
}
