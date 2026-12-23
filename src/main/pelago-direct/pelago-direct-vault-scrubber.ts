// Expanded derived-variant secret scrubber for Controlled Vault Execution Proxy & MCP vault injection (P3-2).
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const SENSITIVE_RESPONSE_HEADER_SUBSTRINGS = [
  'cookie',
  'auth',
  'token',
  'secret',
  'key',
  'session',
  'credential',
  'signature'
] as const

function encodeRfc3986(text: string): string {
  return encodeURIComponent(text).replace(
    /[!'()*~]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

function escapeHtmlBasic(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeGoJsonHtml(jsonEscaped: string): string {
  return jsonEscaped
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/'/g, '\\u0027')
}

function addPercentVariants(target: Set<string>, encoded: string): void {
  if (!encoded || encoded.length < 4) {
    return
  }
  target.add(encoded)
  const lower = encoded.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())
  target.add(lower)
  target.add(encoded.replace(/%20/gi, '+'))
  target.add(lower.replace(/%20/gi, '+'))
}

function addSingleSecretVariants(target: Set<string>, raw: string): void {
  const trimmed = raw.trim()
  if (trimmed.length < 4) {
    return
  }
  target.add(trimmed)
  if (raw !== trimmed && raw.length >= 4) {
    target.add(raw)
  }
  addPercentVariants(target, encodeURIComponent(trimmed))
  addPercentVariants(target, encodeRfc3986(trimmed))
  addPercentVariants(target, new URLSearchParams([['k', trimmed]]).toString().slice(2))

  const buf = Buffer.from(trimmed, 'utf8')
  const b64 = buf.toString('base64')
  target.add(b64)
  const unpadded = b64.replace(/=+$/, '')
  if (unpadded.length >= 5) {
    target.add(unpadded)
  }
  const b64Url = buf.toString('base64url')
  if (b64Url.length >= 5) {
    target.add(b64Url)
  }
  const hexLower = buf.toString('hex')
  target.add(hexLower)
  target.add(hexLower.toUpperCase())

  const jsonEsc = JSON.stringify(trimmed).slice(1, -1)
  if (jsonEsc !== trimmed) {
    target.add(jsonEsc)
  }
  const slashEsc = jsonEsc.replace(/\//g, '\\/')
  if (slashEsc !== jsonEsc) {
    target.add(slashEsc)
  }
  const goEsc = escapeGoJsonHtml(jsonEsc)
  if (goEsc !== jsonEsc) {
    target.add(goEsc)
  }
  const combinedEsc = escapeGoJsonHtml(slashEsc)
  if (combinedEsc !== goEsc && combinedEsc !== slashEsc) {
    target.add(combinedEsc)
  }
  const htmlEsc = escapeHtmlBasic(trimmed)
  if (htmlEsc !== trimmed) {
    target.add(htmlEsc)
    target.add(htmlEsc.replaceAll('&#39;', '&apos;'))
    target.add(htmlEsc.replaceAll('&#39;', '&#x27;'))
  }
}

/** Generates raw + URL/URLSearchParams/RFC3986/Base64/Base64URL/Basic/JSON/HTML/Hex variants for injected secrets. */
export function expandSecretScrubVariants(
  injectedSecrets: readonly string[],
  basicLogins?: string | readonly string[] | null
): string[] {
  const out = new Set<string>()
  const logins = Array.isArray(basicLogins)
    ? basicLogins.map((l) => l.trim()).filter(Boolean)
    : typeof basicLogins === 'string' && basicLogins.trim()
      ? [basicLogins.trim()]
      : []
  for (const raw of injectedSecrets) {
    if (!raw) {
      continue
    }
    const trimmed = raw.trim()
    addSingleSecretVariants(out, raw)
    // Always protect empty-username Basic auth (`:secret` -> Base64) in addition to explicit logins.
    if (trimmed.length >= 4) {
      addSingleSecretVariants(out, `:${trimmed}`)
    }
    for (const login of logins) {
      addSingleSecretVariants(out, `${login}:${trimmed}`)
    }
  }
  return [...out]
}

function replaceExpandedLiteralsFirst(text: string, variants: readonly string[]): string {
  if (!text || variants.length === 0) {
    return text
  }
  // Sort longest-first so compound encodings (Basic/JSON/URL) redact cleanly before shorter substrings.
  const ordered = [...variants].filter((v) => v.length >= 4).sort((a, b) => b.length - a.length)
  let out = text
  for (const variant of ordered) {
    if (out.includes(variant)) {
      out = out.split(variant).join('[REDACTED]')
    }
  }
  return out
}

/** Scrubs expanded actively-injected variants FIRST (before URL re-serialization), then applies full `scrubDirectToolText`. */
export function scrubVaultProxyText(
  raw: string,
  injectedSecrets: readonly string[],
  basicLogins?: string | readonly string[] | null,
  baseSecrets: readonly string[] = []
): string {
  if (!raw) {
    return raw
  }
  const expanded = expandSecretScrubVariants(injectedSecrets, basicLogins)
  const preScrubbed = replaceExpandedLiteralsFirst(raw, expanded)
  const combined = baseSecrets.length > 0 ? [...expanded, ...baseSecrets] : expanded
  return scrubDirectToolText(preScrubbed, combined)
}

/** Removes sensitive auth/session/key/cookie headers and scrubs BEFORE truncating to prevent secret prefix leaks. */
export function filterSafeResponseHeaders(
  headers: Headers,
  scrub?: (value: string) => string
): Record<string, string> {
  const safe: Record<string, string> = {}
  headers.forEach((value, key) => {
    const lower = key.toLowerCase()
    if (!SENSITIVE_RESPONSE_HEADER_SUBSTRINGS.some((sub) => lower.includes(sub))) {
      const cleaned = scrub ? scrub(value) : value
      safe[lower] = cleaned.slice(0, 240)
    }
  })
  return safe
}
