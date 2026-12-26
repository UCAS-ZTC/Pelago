// `_noSecrets` guard & HTML/SVG payload sanitizer for Pelago Sandboxed Generative UI Widgets.

export type WidgetSecretGuardResult = {
  sanitizedHtml: string
  redactedCount: number
  redactedKinds: string[]
  hasBlockedSecrets: boolean
}

const SECRET_RULES: readonly { kind: string; pattern: RegExp; replacement: string }[] = [
  {
    kind: 'private_key',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    replacement: '[REDACTED_PRIVATE_KEY]'
  },
  {
    kind: 'api_key',
    pattern: /\b(?:sk-(?:proj-|ant-api\d+-|live-|test-)?[A-Za-z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{14,}|AKIA[0-9A-Z]{16})\b/g,
    replacement: '[REDACTED_SECRET]'
  },
  {
    kind: 'jwt_token',
    pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{12,}\b/g,
    replacement: '[REDACTED_JWT]'
  },
  {
    kind: 'bearer_token',
    pattern: /(\bBearer\s+)([A-Za-z0-9._~+/=-]{16,})/gi,
    replacement: '$1[REDACTED_TOKEN]'
  },
  {
    kind: 'credentialed_uri',
    pattern: /\b(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql):\/\/([^\s:@/?#]+):([^\s@/?#]+)@/gi,
    replacement: '$1://$2:[REDACTED]@'
  },
  {
    kind: 'auth_assignment',
    pattern: /(\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|auth[_-]?token|_authToken)\s*[:=]\s*["']?)([A-Za-z0-9._~+/=-]{14,})(["']?)/gi,
    replacement: '$1[REDACTED_SECRET]$3'
  }
]

const DANGEROUS_META_OR_BASE_RE = /<(?:base|meta\s+[^>]*http-equiv\s*=\s*["']?refresh)[^>]*>/gi
const URI_ATTR_RE =
  /(\b(?:href|src|xlink:href|action|formaction)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);?/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .replace(/&colon;?/gi, ':')
    .replace(/&tab;?/gi, '\t')
    .replace(/&newline;?/gi, '\n')
}

function stripControlAndSpaceChars(value: string): string {
  let out = ''
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) > 0x20) {
      out += value[i]
    }
  }
  return out
}

function isDangerousScheme(rawValue: string): boolean {
  const decoded = stripControlAndSpaceChars(decodeHtmlEntities(rawValue)).toLowerCase()
  return (
    decoded.startsWith('javascript:') ||
    decoded.startsWith('vbscript:') ||
    decoded.startsWith('data:text/html')
  )
}

function neutralizeDangerousUriAttributes(html: string): string {
  return html.replace(
    URI_ATTR_RE,
    (match: string, prefix: string, dbl?: string, sgl?: string, unquoted?: string) => {
      const rawValue = dbl ?? sgl ?? unquoted ?? ''
      if (!isDangerousScheme(rawValue)) {
        return match
      }
      if (dbl !== undefined) {
        return `${prefix}"#"`
      }
      if (sgl !== undefined) {
        return `${prefix}'#'`
      }
      return `${prefix}#`
    }
  )
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * `_noSecrets` guard: redacts known vault secrets & high-signal secret shapes before any widget markup
 * enters the isolated `<iframe sandbox="allow-scripts">` document or postMessage channel.
 */
export function redactWidgetSecrets(
  rawHtml: string,
  vaultSecrets: readonly string[] = []
): WidgetSecretGuardResult {
  let output = rawHtml
  let redactedCount = 0
  const kinds = new Set<string>()

  // 1. Scrub explicit vault secrets (longest first so substring secrets cannot fragment longer ones).
  const orderedSecrets = vaultSecrets
    .map((s) => s.trim())
    .filter((s) => s.length >= 6)
    .toSorted((a, b) => b.length - a.length)

  for (const secret of orderedSecrets) {
    const re = new RegExp(escapeRegExp(secret), 'g')
    const matches = output.match(re)
    if (matches && matches.length > 0) {
      redactedCount += matches.length
      kinds.add('vault_secret')
      output = output.replace(re, '[REDACTED_VAULT_SECRET]')
    }
  }

  // 2. Scrub high-signal secret patterns.
  for (const rule of SECRET_RULES) {
    const matches = output.match(rule.pattern)
    if (matches && matches.length > 0) {
      redactedCount += matches.length
      kinds.add(rule.kind)
      output = output.replace(rule.pattern, rule.replacement)
    }
  }

  // 3. Neutralize navigation hijack primitives (`<base>`, meta refresh, quoted/unquoted/entity-encoded `javascript:` URIs).
  output = neutralizeDangerousUriAttributes(
    output.replace(DANGEROUS_META_OR_BASE_RE, '<!-- blocked-tag -->')
  )

  return {
    sanitizedHtml: output,
    redactedCount,
    redactedKinds: [...kinds],
    hasBlockedSecrets: redactedCount > 0
  }
}
