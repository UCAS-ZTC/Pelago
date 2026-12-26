import { isIP } from 'node:net'

export const ALLOWED_ORIGINS_ENV_VARS = ['PELAGO_ALLOWED_ORIGINS', 'ORCA_ALLOWED_ORIGINS'] as const

const WORKTREE_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const LOCAL_SAFE_HOST_SUFFIXES = ['.localhost', '.local', '.internal'] as const

export type AllowedOriginEntry = {
  scheme: '' | 'http' | 'https'
  host: string
  port: string
}

export type ParsedAuthority = {
  scheme: '' | 'http' | 'https'
  host: string
  port: string
}

function stripTrailingDot(hostname: string): string {
  return hostname.endsWith('.') ? hostname.slice(0, -1) : hostname
}

function canonicalizeIpv6(host: string): string | null {
  if (isIP(host) !== 6) {
    return null
  }
  try {
    const serialized = new URL(`http://[${host}]/`).hostname
    return serialized.startsWith('[') && serialized.endsWith(']') ? serialized.slice(1, -1) : null
  } catch {
    return null
  }
}

function parsePort(rawPort: string): string | null {
  if (!/^\d{1,5}$/.test(rawPort)) {
    return null
  }
  const value = Number.parseInt(rawPort, 10)
  return value >= 1 && value <= 65535 ? String(value) : null
}

/** Strict authority parser for Host headers and Origin host:port segments. */
export function parseHostAuthority(rawValue: string): { host: string; port: string } | null {
  const trimmed = rawValue.trim()
  if (!trimmed || /[\s/?#@\\]/.test(trimmed)) {
    return null
  }
  if (trimmed.startsWith('[')) {
    const match = /^\[([^\]]+)\](?::(\d+))?$/.exec(trimmed)
    if (!match) {
      return null
    }
    const bare = match[1]!.toLowerCase()
    const canonical = canonicalizeIpv6(bare)
    if (!canonical) {
      return null
    }
    if (match[2] !== undefined) {
      const port = parsePort(match[2])
      return port ? { host: canonical, port } : null
    }
    return { host: canonical, port: '' }
  }
  const firstColon = trimmed.indexOf(':')
  const lastColon = trimmed.lastIndexOf(':')
  if (firstColon !== lastColon) {
    // Unbracketed IPv6 is invalid in HTTP Host / Origin headers.
    return null
  }
  let rawHost = trimmed
  let port = ''
  if (lastColon !== -1) {
    rawHost = trimmed.slice(0, lastColon)
    const parsedPort = parsePort(trimmed.slice(lastColon + 1))
    if (!parsedPort) {
      return null
    }
    port = parsedPort
  }
  const normalizedHost = stripTrailingDot(rawHost.toLowerCase())
  if (!normalizedHost || normalizedHost.includes('[') || normalizedHost.includes(']')) {
    return null
  }
  return { host: normalizedHost, port }
}

/** Strict parser for HTTP/HTTPS Origin headers (rejects null, file://, userinfo, paths). */
export function parseOriginAuthority(rawOrigin: string): ParsedAuthority | null {
  const trimmed = rawOrigin.trim()
  const match = /^(https?):\/\/([^/?#@\s]+)\/?$/i.exec(trimmed)
  if (!match) {
    return null
  }
  const parsed = parseHostAuthority(match[2]!)
  if (!parsed) {
    return null
  }
  return {
    scheme: match[1]!.toLowerCase() as 'http' | 'https',
    host: parsed.host,
    port: parsed.port
  }
}

const CHROME_EXTENSION_ID_RE = /^[a-p]{32}$/

/** Validates a Chromium/Edge 32-char lowercase [a-p] extension ID. */
export function isValidChromeExtensionId(id: string): boolean {
  return CHROME_EXTENSION_ID_RE.test(id.trim().toLowerCase())
}

/** Strict parser for `chrome-extension://<32-char-id>` Origin headers used by MV3 bridges. */
export function parseChromeExtensionOrigin(rawOrigin: string): string | null {
  const trimmed = rawOrigin.trim()
  const match = /^chrome-extension:\/\/([a-p]{32})\/?$/i.exec(trimmed)
  return match ? match[1]!.toLowerCase() : null
}

function effectivePort(port: string, scheme: '' | 'http' | 'https'): string {
  if (port === '' || (scheme === 'http' && port === '80') || (scheme === 'https' && port === '443')) {
    return ''
  }
  return port
}

export function portsEquivalent(
  leftPort: string,
  leftScheme: '' | 'http' | 'https',
  rightPort: string,
  rightScheme: '' | 'http' | 'https'
): boolean {
  if (leftPort === rightPort) {
    return true
  }
  const scheme = leftScheme || rightScheme
  if (scheme) {
    return effectivePort(leftPort, scheme) === effectivePort(rightPort, scheme)
  }
  return (
    (leftPort === '' && (rightPort === '80' || rightPort === '443')) ||
    (rightPort === '' && (leftPort === '80' || leftPort === '443'))
  )
}

export function expectedPortMatches(port: string, expectedPort: number): boolean {
  return port === String(expectedPort) || (port === '' && (expectedPort === 80 || expectedPort === 443))
}

/** Exact loopback hosts (localhost, 127.0.0.0/8, ::1 / expanded IPv6 loopback, ::ffff:127.0.0.0/8) — excludes arbitrary *.localhost subdomains. */
export function isStrictLoopbackHost(host: string): boolean {
  const lower = stripTrailingDot(host.trim().toLowerCase())
  if (lower === 'localhost' || lower === '::1') {
    return true
  }
  if (isIP(lower) === 4) {
    return lower.startsWith('127.')
  }
  const canonical6 = canonicalizeIpv6(lower)
  if (!canonical6) {
    return false
  }
  if (canonical6 === '::1') {
    return true
  }
  // RFC 4291 IPv4-mapped IPv6 addresses in 127.0.0.0/8 serialize via WHATWG URL as `::ffff:7fXX:XXXX`.
  return /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(canonical6)
}

/** Hosts public DNS cannot bind to an attacker domain: IPs, single-label local names, and local suffixes. */
export function isLocalNonRebindableHost(host: string): boolean {
  if (isStrictLoopbackHost(host) || isIP(host) !== 0 || !host.includes('.')) {
    return true
  }
  return LOCAL_SAFE_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
}

export function isValidWorktreeLabelHost(host: string, suffix: string): boolean {
  if (!host.endsWith(suffix)) {
    return false
  }
  return WORKTREE_LABEL_PATTERN.test(host.slice(0, -suffix.length))
}

/** Parses comma/whitespace-separated origins or host[:port] values into normalized allowlist entries. */
export function parseAllowedOriginEntries(
  rawValues: string | readonly (string | AllowedOriginEntry | null | undefined)[] | undefined
): AllowedOriginEntry[] {
  if (!rawValues) {
    return []
  }
  const items: (string | AllowedOriginEntry)[] = []
  if (typeof rawValues === 'string') {
    for (const part of rawValues.split(/[,\s]+/)) {
      if (part) {
        items.push(part)
      }
    }
  } else {
    for (const entry of rawValues) {
      if (typeof entry === 'string') {
        for (const part of entry.split(/[,\s]+/)) {
          if (part) {
            items.push(part)
          }
        }
      } else if (entry) {
        items.push(entry)
      }
    }
  }
  const parsed: AllowedOriginEntry[] = []
  for (const item of items) {
    if (typeof item !== 'string') {
      if (item.host) {
        parsed.push({
          scheme: item.scheme,
          host: stripTrailingDot(item.host.toLowerCase()),
          port: item.port
        })
      }
      continue
    }
    const trimmed = item.trim()
    if (!trimmed || trimmed === '*') {
      continue
    }
    if (trimmed.includes('://')) {
      const urlMatch = /^(https?|wss?):\/\/([^/?#@\s]+)(?:[/?#].*)?$/i.exec(trimmed)
      const authority = urlMatch ? parseHostAuthority(urlMatch[2]!) : null
      if (urlMatch && authority) {
        const rawScheme = urlMatch[1]!.toLowerCase()
        parsed.push({
          scheme: rawScheme === 'https' || rawScheme === 'wss' ? 'https' : 'http',
          host: authority.host,
          port: authority.port
        })
      }
      continue
    }
    const authority = parseHostAuthority(trimmed)
    if (authority) {
      parsed.push({ scheme: '', host: authority.host, port: authority.port })
    }
  }
  return parsed
}

export function readEnvAllowedOrigins(): AllowedOriginEntry[] {
  const combined: string[] = []
  for (const envName of ALLOWED_ORIGINS_ENV_VARS) {
    const value = process.env[envName]
    if (value?.trim()) {
      combined.push(value)
    }
  }
  return parseAllowedOriginEntries(combined)
}

export function matchesAllowlist(
  allowlist: readonly AllowedOriginEntry[],
  candidate: ParsedAuthority
): boolean {
  return allowlist.some(
    (entry) =>
      entry.host === candidate.host &&
      portsEquivalent(entry.port, entry.scheme, candidate.port, candidate.scheme) &&
      (!entry.scheme || !candidate.scheme || entry.scheme === candidate.scheme)
  )
}
