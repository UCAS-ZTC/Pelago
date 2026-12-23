// Strict host-binding, private/loopback detection, and allowedHosts matching for Pelago Credential Vault.

export const PELAGO_VAULT_MAX_ALLOWED_HOSTS = 20

const VALID_DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

const ALLOWED_PUBLIC_PORTS = new Set(['80', '443', '8080', '8443'])

function isPrivateOrLoopbackIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false
  }
  const [a, b] = parts as [number, number, number, number]
  return (
    a === 127 ||
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  )
}

function unwrapMappedIpv4(innerIpv6: string): string | null {
  const dotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(innerIpv6)
  if (dotted) {
    return dotted[1]!
  }
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(innerIpv6)
  if (mapped) {
    const hi = Number.parseInt(mapped[1]!, 16)
    const lo = Number.parseInt(mapped[2]!, 16)
    return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
  }
  return null
}

function isForbiddenIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true
  }
  const [a, b] = parts as [number, number, number, number]
  return a === 0 || (a === 169 && b === 254) || a >= 224 || ip === '100.100.100.200'
}

function isForbiddenIpv6(bracketedOrRaw: string): boolean {
  const inner = bracketedOrRaw.replace(/^\[|\]$/g, '').toLowerCase()
  if (!inner || inner.includes('%')) {
    return true
  }
  if (
    inner === '::' ||
    inner.startsWith('fe8') ||
    inner.startsWith('fe9') ||
    inner.startsWith('fea') ||
    inner.startsWith('feb') ||
    inner.startsWith('ff')
  ) {
    return true
  }
  if (inner === 'fd00:ec2::254') {
    return true
  }
  const mappedIpv4 = unwrapMappedIpv4(inner)
  if (mappedIpv4) {
    return isForbiddenIpv4(mappedIpv4)
  }
  return false
}

export function isPrivateOrLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.+$/, '')
  if (
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h.endsWith('.internal') ||
    h.endsWith('.lan') ||
    h.endsWith('.ts.net') ||
    h.endsWith('.home.arpa')
  ) {
    return true
  }
  if ((h.startsWith('[') && h.endsWith(']')) || h.includes(':')) {
    const inner = h.replace(/^\[|\]$/g, '').split('%', 1)[0] ?? ''
    if (inner === '::1') {
      return true
    }
    // Unique-local IPv6 (fc00::/7), excluding AWS IPv6 IMDS fd00:ec2::254.
    if ((inner.startsWith('fc') || inner.startsWith('fd')) && inner !== 'fd00:ec2::254') {
      return true
    }
    const mappedIpv4 = unwrapMappedIpv4(inner)
    return mappedIpv4 ? isPrivateOrLoopbackIpv4(mappedIpv4) : false
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    return isPrivateOrLoopbackIpv4(h)
  }
  return false
}

/** Normalizes a single allowed-host rule (`api.github.com`, `*.linear.app`, or `127.0.0.1:8080` when private opt-in). */
export function normalizeVaultAllowedHostRule(
  raw: string,
  options: { allowPrivateNetwork?: boolean } = {}
): string | null {
  let value = raw.trim().toLowerCase()
  if (!value || value.length > 255 || /[\p{Cc}\s]/u.test(value)) {
    return null
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      const parsed = new URL(value)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null
      }
      value = parsed.port
        ? `${parsed.hostname.toLowerCase()}:${parsed.port}`
        : parsed.hostname.toLowerCase()
    } catch {
      return null
    }
  }
  value = value.split(/[/?#]/, 1)[0] ?? ''
  let hostPart = value
  let portPart = ''
  if (value.startsWith('[')) {
    const closeIdx = value.indexOf(']')
    if (closeIdx === -1) {
      return null
    }
    hostPart = value.slice(0, closeIdx + 1)
    const rest = value.slice(closeIdx + 1)
    if (rest.startsWith(':')) {
      portPart = rest.slice(1)
    } else if (rest.length > 0) {
      return null
    }
  } else {
    const lastColon = value.lastIndexOf(':')
    if (lastColon !== -1 && value.indexOf(':') === lastColon) {
      hostPart = value.slice(0, lastColon)
      portPart = value.slice(lastColon + 1)
    }
  }
  if (portPart) {
    if (!/^\d{1,5}$/.test(portPart)) {
      return null
    }
    const portNum = Number.parseInt(portPart, 10)
    if (portNum < 1 || portNum > 65535) {
      return null
    }
  }
  const wildcard = hostPart.startsWith('*.')
  let bare = (wildcard ? hostPart.slice(2) : hostPart).replace(/\.+$/, '')
  if (!bare) {
    return null
  }
  try {
    const parsedHost = new URL(`http://${bare}`).hostname.toLowerCase().replace(/\.+$/, '')
    if (!parsedHost) {
      return null
    }
    bare = parsedHost
  } catch {
    return null
  }
  const isIpv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(bare)
  const isBracketIpv6 = bare.startsWith('[') && bare.endsWith(']')
  if (isIpv4 || isBracketIpv6 || bare === 'localhost') {
    if (wildcard || !options.allowPrivateNetwork) {
      return null
    }
    if ((isIpv4 && isForbiddenIpv4(bare)) || (isBracketIpv6 && isForbiddenIpv6(bare))) {
      return null
    }
    // Loopback targets MUST bind an explicit port so ephemeral internal control-plane ports are never wildcard-matched.
    const mappedIpv4 = isBracketIpv6 ? unwrapMappedIpv4(bare.slice(1, -1).toLowerCase()) : null
    const isLoopbackLiteral =
      bare === 'localhost' ||
      bare.startsWith('127.') ||
      bare === '[::1]' ||
      Boolean(mappedIpv4?.startsWith('127.'))
    if (isLoopbackLiteral && !portPart) {
      return null
    }
    return portPart ? `${bare}:${portPart}` : bare
  }
  const labels = bare.split('.')
  if (labels.length < 2 || labels.some((l) => !VALID_DOMAIN_LABEL_RE.test(l))) {
    return null
  }
  if (
    bare === 'metadata.google.internal' ||
    bare === 'metadata.goog' ||
    (!options.allowPrivateNetwork && isPrivateOrLoopbackHostname(bare))
  ) {
    return null
  }
  if (!options.allowPrivateNetwork && portPart && !ALLOWED_PUBLIC_PORTS.has(portPart)) {
    return null
  }
  const canonicalHost = wildcard ? `*.${bare}` : bare
  return portPart ? `${canonicalHost}:${portPart}` : canonicalHost
}

export function parseVaultAllowedHostsWithInvalid(
  raw: string,
  options: { allowPrivateNetwork?: boolean } = {}
): { valid: string[]; invalid: string[]; overflowed: number } {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const valid: string[] = []
  const seen = new Set<string>()
  const invalid: string[] = []
  let overflowed = 0
  for (const tok of tokens) {
    const norm = normalizeVaultAllowedHostRule(tok, options)
    if (!norm) {
      invalid.push(tok)
    } else if (!seen.has(norm)) {
      if (valid.length < PELAGO_VAULT_MAX_ALLOWED_HOSTS) {
        seen.add(norm)
        valid.push(norm)
      } else {
        overflowed += 1
      }
    }
  }
  return { valid, invalid, overflowed }
}

/** Matches a parsed target URL against normalized `allowedHosts` rules (strict HTTPS + 443 for public targets). */
export function matchesVaultAllowedHost(
  targetUrl: URL,
  allowedHosts: readonly string[],
  allowPrivateNetwork = false
): boolean {
  if (allowedHosts.length === 0) {
    return false
  }
  const targetHost = targetUrl.hostname.toLowerCase().replace(/\.+$/, '')
  const targetPort = targetUrl.port || (targetUrl.protocol === 'https:' ? '443' : '80')
  const targetIsPrivate = isPrivateOrLoopbackHostname(targetHost)
  if (!allowPrivateNetwork && targetUrl.protocol !== 'https:') {
    return false
  }
  if (allowPrivateNetwork && !targetIsPrivate && targetUrl.protocol !== 'https:') {
    return false
  }
  for (const rawRule of allowedHosts) {
    const norm = normalizeVaultAllowedHostRule(rawRule, { allowPrivateNetwork })
    if (!norm) {
      continue
    }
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
      if (rulePort !== targetPort) {
        continue
      }
    } else if (!targetIsPrivate && targetPort !== '443') {
      continue
    }
    if (ruleHost.startsWith('*.')) {
      const suffix = ruleHost.slice(2)
      if (targetHost.endsWith(`.${suffix}`) && targetHost.length > suffix.length + 1) {
        return true
      }
    } else if (targetHost === ruleHost) {
      return true
    }
  }
  return false
}
