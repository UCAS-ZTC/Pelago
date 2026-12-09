// Pathname normalization and strict Gemini `/v1beta/models` route scoping helpers.
const GEMINI_ACTION_RE = /^[a-zA-Z0-9_-]+$/
const GEMINI_ALLOWED_POST_ACTIONS = new Set([
  'generateContent',
  'streamGenerateContent',
  'countTokens'
])
const PATH_CONTROL_CHAR_RE = /\p{Cc}/u

export function normalizeGatewayPathname(pathname: string): string {
  if (pathname.length <= 1) {
    return pathname
  }
  const stripped = pathname.replace(/\/+$/, '')
  return stripped.length > 0 ? stripped : '/'
}

export type ParsedGeminiModelPath = { isList: true } | { isList: false; action: string }

/** Strictly parses `/v1beta/models[/{model}[:action]]`, decoding `%3A` and blocking dot-segments. */
export function parseGeminiModelPath(pathname: string): ParsedGeminiModelPath | null {
  const clean = normalizeGatewayPathname(pathname)
  if (clean === '/v1beta/models') {
    return { isList: true }
  }
  if (!clean.startsWith('/v1beta/models/')) {
    return null
  }
  const rest = clean.slice('/v1beta/models/'.length)
  if (
    !rest ||
    rest.includes('\\') ||
    rest.startsWith('/') ||
    rest.endsWith('/') ||
    rest.includes('//')
  ) {
    return null
  }
  const segments = rest.split('/')
  let action = ''
  for (let i = 0; i < segments.length; i += 1) {
    let decoded: string
    try {
      decoded = decodeURIComponent(segments[i]!)
    } catch {
      return null
    }
    if (
      !decoded ||
      decoded === '.' ||
      decoded === '..' ||
      decoded.includes('/') ||
      decoded.includes('\\') ||
      PATH_CONTROL_CHAR_RE.test(decoded)
    ) {
      return null
    }
    const colonIdx = decoded.indexOf(':')
    if (colonIdx !== -1) {
      if (i !== segments.length - 1 || decoded.includes(':', colonIdx + 1)) {
        return null
      }
      const modelTail = decoded.slice(0, colonIdx)
      action = decoded.slice(colonIdx + 1)
      if (!modelTail || modelTail === '.' || modelTail === '..' || !GEMINI_ACTION_RE.test(action)) {
        return null
      }
    }
  }
  return { isList: false, action }
}

/** Restricts Gemini routes to `/v1beta/models` (method & action allowlist) and rewrites model ID. */
export function rewriteGeminiScopedPath(
  pathname: string,
  targetModel: string,
  method?: 'GET' | 'POST'
): string | null {
  const parsed = parseGeminiModelPath(pathname)
  if (!parsed) {
    return null
  }
  if (parsed.isList) {
    return method === 'POST' ? null : '/v1beta/models'
  }
  if (method === 'GET' && parsed.action !== '') {
    return null
  }
  if (method === 'POST' && !GEMINI_ALLOWED_POST_ACTIONS.has(parsed.action)) {
    return null
  }
  if (parsed.action !== '' && !GEMINI_ALLOWED_POST_ACTIONS.has(parsed.action)) {
    return null
  }
  if (PATH_CONTROL_CHAR_RE.test(targetModel) || targetModel.includes('\\')) {
    return null
  }
  const bareModel = targetModel
    .trim()
    .replace(/^models\//i, '')
    .trim()
  if (!bareModel) {
    return null
  }
  const parts = bareModel.split('/')
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) {
    return null
  }
  const encodedModel = parts.map((seg) => encodeURIComponent(seg)).join('/')
  return `/v1beta/models/${encodedModel}${parsed.action ? `:${parsed.action}` : ''}`
}
