// Shared controlled web-access policy normalization, domain filtering & effective bot resolution.
export const PELAGO_WEB_ACCESS_MAX_DOMAINS = 100

export type PelagoWebAccessPolicy = {
  enabled: boolean
  allowedDomains: string[]
  blockedDomains: string[]
}

const VALID_DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

function stripHostnameWrapping(raw: string): string {
  let value = raw.trim().toLowerCase()
  if (!value) {
    return ''
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    try {
      value = new URL(value).hostname.toLowerCase()
    } catch {
      value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    }
  }
  value = value.split(/[/?#]/, 1)[0] ?? ''
  value = value.replace(/:\d+$/, '')
  value = value.replace(/^\*\./, '').replace(/^\.+|\.+$/g, '')
  // Convert IDN / non-ASCII domains to punycode (`xn--...`) so allowlist/blocklist match URL hostnames.
  if (value && /[^\x20-\x7e]/.test(value)) {
    try {
      value = new URL(`https://${value}`).hostname.toLowerCase().replace(/\.+$/, '')
    } catch {
      return ''
    }
  }
  return value
}

/** Normalizes a domain suffix entry (e.g. `*.Docs.GitHub.com` or IDN -> ASCII punycode), returning null if invalid. */
export function normalizeWebDomainEntry(raw: string): string | null {
  const host = stripHostnameWrapping(raw)
  if (!host || host.length > 253 || !host.includes('.')) {
    return null
  }
  // Reject IP literals or bracketed IPv6 in domain lists; SSRF guard handles IPs separately.
  if (/^\d+(?:\.\d+){3}$/.test(host) || host.includes(':') || host.includes('[')) {
    return null
  }
  const labels = host.split('.')
  if (labels.length < 2 || labels.some((label) => !VALID_DOMAIN_LABEL_RE.test(label))) {
    return null
  }
  return host
}

/** Deduplicates and normalizes a domain allowlist/blocklist up to `PELAGO_WEB_ACCESS_MAX_DOMAINS`. */
export function normalizeWebDomainList(raw?: readonly string[] | null): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string') {
      continue
    }
    const norm = normalizeWebDomainEntry(entry)
    if (norm && !seen.has(norm)) {
      seen.add(norm)
      out.push(norm)
      if (out.length >= PELAGO_WEB_ACCESS_MAX_DOMAINS) {
        break
      }
    }
  }
  return out
}

/** Parses user-entered comma, semicolon, or whitespace separated domain suffixes. */
export function parseWebDomainsText(raw: string): string[] {
  return normalizeWebDomainList(raw.split(/[\s,;]+/))
}

/** Parses user-entered domain text and reports any rejected/invalid tokens for inline UX feedback. */
export function parseWebDomainsWithInvalid(raw: string): { valid: string[]; invalid: string[] } {
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean)
  const valid: string[] = []
  const seen = new Set<string>()
  const invalid: string[] = []
  for (const tok of tokens) {
    const norm = normalizeWebDomainEntry(tok)
    if (!norm) {
      invalid.push(tok)
    } else if (!seen.has(norm) && valid.length < PELAGO_WEB_ACCESS_MAX_DOMAINS) {
      seen.add(norm)
      valid.push(norm)
    }
  }
  return { valid, invalid }
}

/** True when `hostname` equals `domain` or is a strict subdomain of `domain`. */
export function matchesWebDomainSuffix(hostname: string, domain: string): boolean {
  const normHost = hostname.trim().toLowerCase().replace(/\.+$/, '')
  const normDomain = domain.trim().toLowerCase().replace(/^\*\./, '').replace(/^\.+|\.+$/g, '')
  if (!normHost || !normDomain) {
    return false
  }
  return normHost === normDomain || normHost.endsWith(`.${normDomain}`)
}

/** Evaluates company allowlist/blocklist rules against a normalized hostname (blocklist always wins). */
export function evaluateWebDomainPolicy(
  hostname: string,
  policy: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
): { allowed: true } | { allowed: false; reason: string } {
  const normHost = hostname.trim().toLowerCase().replace(/\.+$/, '')
  if (!normHost) {
    return { allowed: false, reason: 'Target URL is missing a valid hostname.' }
  }
  for (const blocked of policy.blockedDomains) {
    if (matchesWebDomainSuffix(normHost, blocked)) {
      return {
        allowed: false,
        reason: `Domain "${normHost}" is blocked by company web-access policy (rule: ${blocked}).`
      }
    }
  }
  if (policy.allowedDomains.length > 0) {
    const matched = policy.allowedDomains.some((allowed) => matchesWebDomainSuffix(normHost, allowed))
    if (!matched) {
      return {
        allowed: false,
        reason: `Domain "${normHost}" is not in the company web-access allowlist.`
      }
    }
  }
  return { allowed: true }
}

/** Resolves effective web-access policy for a session by combining company defaults with optional per-bot override. */
export function resolveEffectiveWebAccessPolicy(
  defaults: {
    defaultWebAccessEnabled?: boolean
    webAccessAllowedDomains?: readonly string[]
    webAccessBlockedDomains?: readonly string[]
  } | null | undefined,
  bot?: { webAccessEnabled?: boolean } | null
): PelagoWebAccessPolicy {
  const companyEnabled = defaults?.defaultWebAccessEnabled !== false
  const enabled =
    typeof bot?.webAccessEnabled === 'boolean' ? bot.webAccessEnabled : companyEnabled
  return {
    enabled,
    allowedDomains: normalizeWebDomainList(defaults?.webAccessAllowedDomains),
    blockedDomains: normalizeWebDomainList(defaults?.webAccessBlockedDomains)
  }
}

/** Narrows requested search domains against company policy (never widens allowlist or bypasses blocklist). */
export function narrowRequestedWebDomains(
  requestedDomains: readonly string[] | undefined,
  policy: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
): { domains: string[]; rejectedReason?: string } {
  if (!requestedDomains || requestedDomains.length === 0) {
    return { domains: [...policy.allowedDomains] }
  }
  const normalized = normalizeWebDomainList(requestedDomains)
  if (normalized.length === 0) {
    return { domains: [...policy.allowedDomains] }
  }
  const permitted = normalized.filter((d) => evaluateWebDomainPolicy(d, policy).allowed)
  if (permitted.length === 0) {
    return {
      domains: [],
      rejectedReason: 'All requested search domains are blocked or outside the company allowlist.'
    }
  }
  return { domains: permitted }
}

/** Deterministic string array comparison helper for privilege-escalation detection. */
export function sameNormalizedWebDomains(
  a?: readonly string[] | null,
  b?: readonly string[] | null
): boolean {
  const left = normalizeWebDomainList(a)
  const right = normalizeWebDomainList(b)
  return left.length === right.length && left.every((entry, idx) => entry === right[idx])
}
