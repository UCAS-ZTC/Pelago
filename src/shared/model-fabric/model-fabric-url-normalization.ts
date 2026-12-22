// Pure base URL normalization, endpoint joining, and secret scrubbing for Model Fabric providers.
import type { ModelFabricProtocol } from './model-fabric-identifiers'

const CONTROL_CHAR_RE = /\p{Cc}/u
const MAX_URL_LENGTH = 2048
const TRAILING_VERSION_RE = /\/v\d+(?:beta\d*|alpha\d*)?(?:\/openai)?$/i
const GEMINI_TAIL_MODELS_RE = /(?:\/v\d+(?:beta\d*|alpha\d*)?)?\/models(?:\/[^/]+)?$/i
const GEMINI_TAIL_VERSION_RE = /\/v\d+(?:beta\d*|alpha\d*)?$/i
const ANTHROPIC_TAIL_V1_RE = /(?:\/v1)+$/i

const ENDPOINT_SUFFIXES_COMMON = [
  '/chat/completions',
  '/completions',
  '/responses',
  '/messages',
  '/models'
] as const

const QUERY_SECRET_KEYS = new Set([
  'key',
  'api_key',
  'api-key',
  'apikey',
  'x-api-key',
  'x-goog-api-key',
  'token',
  'access_token',
  'access-token',
  'auth_token',
  'auth',
  'authorization',
  'secret',
  'client_secret',
  'password'
])

const TRAILING_URL_PUNCT_RE = /[.,;:!?)\]`]+$/
const FALLBACK_CREDS_RE = /(https?:\/\/)[^:@/\s]+:[^@/\s]+@/gi
const FALLBACK_QUERY_SECRET_RE =
  /([?&](?:key|api[-_]?key|apikey|x-api-key|x-goog-api-key|token|access[-_]?token|auth_token|auth|authorization|secret|client_secret|password)=)[^&\s"'<>)\]]+/gi

function trimTrailingDots(value: string): string {
  let end = value.length
  while (end > 0 && value.charCodeAt(end - 1) === 46) {
    end -= 1
  }
  return value.slice(0, end)
}

/** True only for exact loopback literals (`127.0.0.1`, `::1`, `localhost`). Rejects `*.localhost` and `localhost.`. */
export function isExplicitLoopbackHost(hostname: string): boolean {
  const lower = hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  return lower === '127.0.0.1' || lower === '::1' || lower === 'localhost'
}

/** Rejects `*.localhost` (WebKit DNS hazard), `localhost.`, and well-known cloud metadata hostnames. */
export function isForbiddenHostLabel(hostname: string): boolean {
  const unbracketed = hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  const bare = trimTrailingDots(unbracketed)
  if (bare === 'localhost' && unbracketed !== 'localhost') {
    return true
  }
  return (
    bare.endsWith('.localhost') ||
    bare === 'metadata.google.internal' ||
    bare === 'metadata.goog' ||
    bare === 'metadata'
  )
}

function collapseAndStripSlashes(pathname: string): string {
  const collapsed = pathname.replace(/\/{2,}/g, '/')
  let end = collapsed.length
  while (end > 0 && collapsed.charCodeAt(end - 1) === 47) {
    end -= 1
  }
  return collapsed.slice(0, end)
}

function stripPastedEndpointSuffix(pathname: string, protocol: ModelFabricProtocol): string {
  let current = collapseAndStripSlashes(pathname)

  if (protocol === 'gemini') {
    current = collapseAndStripSlashes(current.replace(GEMINI_TAIL_MODELS_RE, ''))
    current = collapseAndStripSlashes(current.replace(GEMINI_TAIL_VERSION_RE, ''))
    return current
  }

  const lower = current.toLowerCase()
  for (const suffix of ENDPOINT_SUFFIXES_COMMON) {
    if (lower.endsWith(suffix)) {
      current = collapseAndStripSlashes(current.slice(0, current.length - suffix.length))
      break
    }
  }

  if (protocol === 'anthropic-messages') {
    current = collapseAndStripSlashes(current.replace(ANTHROPIC_TAIL_V1_RE, ''))
  } else if (ANTHROPIC_TAIL_V1_RE.test(current)) {
    current = current.replace(ANTHROPIC_TAIL_V1_RE, '/v1')
  }

  return current
}

export type NormalizedBaseUrlResult =
  | { ok: true; normalized: string; strippedSuffix: boolean }
  | { ok: false; reason: string }

/** Validates and normalizes a user-entered provider base URL (strips pasted endpoint suffixes). */
export function normalizeProviderBaseUrl(
  raw: string,
  protocol: ModelFabricProtocol
): NormalizedBaseUrlResult {
  if (CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, reason: 'Base URL cannot contain control characters.' }
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, reason: 'Base URL is required.' }
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    return { ok: false, reason: 'Base URL exceeds maximum length.' }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, reason: 'Base URL must be a valid http:// or https:// URL.' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http:// and https:// base URLs are supported.' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Base URL must not contain embedded credentials.' }
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, reason: 'Base URL must not include query parameters or fragments.' }
  }
  if (!parsed.hostname || isForbiddenHostLabel(parsed.hostname)) {
    return { ok: false, reason: 'Base URL hostname is not permitted.' }
  }

  const originalPath = collapseAndStripSlashes(parsed.pathname)
  const cleanedPath = stripPastedEndpointSuffix(originalPath, protocol)
  const normalized = `${parsed.origin}${cleanedPath}`
  return { ok: true, normalized, strippedSuffix: cleanedPath !== originalPath }
}

export type ProviderEndpointKind =
  | 'models'
  | 'chat-completions'
  | 'responses'
  | 'anthropic-messages'
  | 'gemini-models'

/** Joins a normalized provider base URL with an API endpoint path without doubling `/v1`. */
export function joinProviderEndpoint(
  normalizedBaseUrl: string,
  kind: ProviderEndpointKind
): string {
  const parsed = new URL(normalizedBaseUrl)
  const basePath = collapseAndStripSlashes(parsed.pathname)
  const hasVersionTail = TRAILING_VERSION_RE.test(basePath)

  switch (kind) {
    case 'chat-completions':
      return `${parsed.origin}${basePath}${hasVersionTail ? '' : '/v1'}/chat/completions`
    case 'responses':
      return `${parsed.origin}${basePath}${hasVersionTail ? '' : '/v1'}/responses`
    case 'models':
      return `${parsed.origin}${basePath}${hasVersionTail ? '' : '/v1'}/models`
    case 'anthropic-messages': {
      const root = basePath.replace(ANTHROPIC_TAIL_V1_RE, '')
      return `${parsed.origin}${root}/v1/messages`
    }
    case 'gemini-models': {
      const root = basePath.replace(GEMINI_TAIL_VERSION_RE, '')
      return `${parsed.origin}${root}/v1beta/models`
    }
  }
}

/** Safely joins a Gemini pass-through subpath, blocking path traversal, fragments, and origin escape. */
export function joinGeminiPassThroughUrl(
  normalizedBaseUrl: string,
  incomingPathAndQuery: string
): string {
  const parsed = new URL(normalizedBaseUrl)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Gemini base URL must use http:// or https://.')
  }
  if (
    CONTROL_CHAR_RE.test(incomingPathAndQuery) ||
    incomingPathAndQuery.includes('\\') ||
    incomingPathAndQuery.includes('#')
  ) {
    throw new Error('Invalid characters in Gemini request path.')
  }
  const suffix = incomingPathAndQuery.startsWith('/')
    ? incomingPathAndQuery
    : `/${incomingPathAndQuery}`
  if (suffix.startsWith('//')) {
    throw new Error('Protocol-relative path is not allowed.')
  }
  const rawBasePath = collapseAndStripSlashes(parsed.pathname)
  const incomingHasVersion = /^\/v\d+(?:beta\d*|alpha\d*)?(?:\/|$|\?)/i.test(suffix)
  const rootPath = incomingHasVersion
    ? collapseAndStripSlashes(rawBasePath.replace(GEMINI_TAIL_VERSION_RE, ''))
    : rawBasePath

  const resolved = new URL(`${parsed.origin}${rootPath}${suffix}`)
  if (resolved.origin !== parsed.origin) {
    throw new Error('Gemini request path escaped base origin.')
  }
  if (rootPath && resolved.pathname !== rootPath && !resolved.pathname.startsWith(`${rootPath}/`)) {
    throw new Error('Gemini request path escaped provider base path.')
  }
  if (suffix.startsWith('/v1beta/models')) {
    const modelsPrefix = `${rootPath}/v1beta/models`
    if (resolved.pathname !== modelsPrefix && !resolved.pathname.startsWith(`${modelsPrefix}/`)) {
      throw new Error('Gemini request path escaped /v1beta/models scope.')
    }
  }
  return resolved.toString()
}

/** Builds a canonical Gemini action URL (`/v1beta/models/<model>:<action>`) safely. */
export function joinGeminiActionEndpoint(
  normalizedBaseUrl: string,
  targetModel: string,
  action: 'generateContent' | 'streamGenerateContent' | 'countTokens'
): string {
  if (CONTROL_CHAR_RE.test(targetModel)) {
    throw new Error('Invalid Gemini model identifier.')
  }
  const bare = targetModel
    .trim()
    .replace(/^models\//i, '')
    .trim()
  if (!bare) {
    throw new Error('Invalid Gemini model identifier.')
  }
  const query = action === 'streamGenerateContent' ? '?alt=sse' : ''
  return joinGeminiPassThroughUrl(
    normalizedBaseUrl,
    `/v1beta/models/${encodeURIComponent(bare)}:${action}${query}`
  )
}

const KNOWN_AUTH_TOKEN_PREFIX_RE =
  /^(?:sk-|pk-|rk-|gh[pousr]_|github_pat_|glpat-|xox[baprse]-|eyJ|AIza|plg_|AKIA|ya29\.)/
const AUTH_SCHEME_TOKEN_RE =
  /\b((?:(?:Proxy-)?Authorization\s*[:=]\s*)?(?:Bearer|Basic|Token|ApiKey)\s+)([A-Za-z0-9._~+/=:-]{6,})(?=$|[\s"',;)}\]])/gi

function looksLikeAuthCredentialToken(token: string, hasAuthHeader: boolean): boolean {
  if (hasAuthHeader || KNOWN_AUTH_TOKEN_PREFIX_RE.test(token)) {
    return true
  }
  if (token.length < 8) {
    return false
  }
  // Base64 / opaque URL-safe symbols (`~`, `+`, `/`, trailing `=`) or colon-delimited credentials (`id:secret99`).
  if (/[~+/]/.test(token) || /={1,2}$/.test(token)) {
    return true
  }
  const hasDigit = /\d/.test(token)
  const hasLetter = /[A-Za-z]/.test(token)
  const hasTokenPunct = /[_:]|[A-Za-z0-9]\.[A-Za-z0-9]/.test(token)
  if (hasDigit && hasLetter && (token.length >= 12 || hasTokenPunct || token.includes('-'))) {
    return true
  }
  if (token.length >= 12) {
    if (hasTokenPunct) {
      return true
    }
    // Base64-encoded credentials without digits/padding (e.g. `dXNlcjpwYXNz`) switch case >= 3 times, unlike prose words.
    let transitions = 0
    for (let i = 1; i < token.length; i += 1) {
      const prevUpper = token.charCodeAt(i - 1) >= 65 && token.charCodeAt(i - 1) <= 90
      const currUpper = token.charCodeAt(i) >= 65 && token.charCodeAt(i) <= 90
      if (prevUpper !== currUpper) {
        transitions += 1
      }
    }
    if (transitions >= 3) {
      return true
    }
  }
  return false
}

/** Scrubs API keys/tokens from URLs (including malformed/punctuated URLs) and auth headers. */
export function scrubUrlSecrets(text: string): string {
  if (!text) {
    return text
  }
  const scrubbedUrls = text.replace(/https?:\/\/[^\s"'<>]+/gi, (rawMatch) => {
    const trailing = TRAILING_URL_PUNCT_RE.exec(rawMatch)?.[0] ?? ''
    const core = trailing ? rawMatch.slice(0, -trailing.length) : rawMatch
    try {
      const url = new URL(core)
      let mutated = false
      if (url.username || url.password) {
        url.username = ''
        url.password = ''
        mutated = true
      }
      for (const [k] of url.searchParams) {
        if (QUERY_SECRET_KEYS.has(k.toLowerCase())) {
          url.searchParams.set(k, 'REDACTED')
          mutated = true
        }
      }
      return `${mutated ? url.toString() : core}${trailing}`
    } catch {
      const safe = core
        .replace(FALLBACK_CREDS_RE, '$1REDACTED@')
        .replace(FALLBACK_QUERY_SECRET_RE, '$1REDACTED')
      return `${safe}${trailing}`
    }
  })
  return scrubbedUrls
    .replace(AUTH_SCHEME_TOKEN_RE, (full, prefix: string, token: string) =>
      looksLikeAuthCredentialToken(token, /authorization\s*[:=]/i.test(prefix))
        ? `${prefix}REDACTED`
        : full
    )
    .replace(/\b((?:x-api-key|x-goog-api-key|x-subscription-token|api-key)\s*[:=]\s*)[^\s"',;)}\]]+/gi, '$1REDACTED')
    .replace(/\b(sk-[A-Za-z0-9_-]{10,})/g, 'sk-REDACTED')
    .replace(/\bplg_a2a_[0-9a-f]{24,}\b/gi, 'plg_a2a_REDACTED')
    .replace(/\b(AIza[0-9A-Za-z_-]{16,})/g, 'AIza-REDACTED')
}
