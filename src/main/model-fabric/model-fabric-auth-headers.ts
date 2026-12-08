// Upstream authentication header assembly, CRLF sanitization, secret redaction, and 401 learning.
import type {
  ModelFabricAuthMode,
  ModelFabricLearnedAuthMode,
  ModelFabricProtocol
} from '../../shared/model-fabric/model-fabric-identifiers'
import { scrubUrlSecrets } from '../../shared/model-fabric/model-fabric-url-normalization'

export const DEFAULT_ANTHROPIC_VERSION = '2023-06-01'

/** Order tried when a third-party Anthropic relay rejects simultaneous `x-api-key` + `Authorization`. */
export const ONE_AUTH_RETRY_ORDER: readonly ModelFabricLearnedAuthMode[] = ['x-api-key', 'bearer']

const SAFE_HEADER_VALUE_RE = /^[\t \x21-\x7e]+$/
const AUTH_HEADER_NAMES = new Set(['authorization', 'x-api-key', 'x-goog-api-key'])

const BOTH_AUTH_REFUSED_PHRASES = [
  '同时',
  '并存',
  '共存',
  '只能使用一个',
  '只能选择一个',
  '只能有一个',
  'cannot both',
  "can't both",
  'can not both',
  'cannot be both',
  'cannot send both',
  'do not send both',
  'not both',
  'used together',
  'sent together',
  'at the same time',
  'simultaneous',
  'mutually exclusive',
  'multiple auth',
  'conflicting auth',
  'more than one',
  'only one of',
  'only one auth',
  'only one header',
  'both present',
  'both be present',
  'both provided',
  'both be provided'
] as const

function isOfficialAnthropicHost(baseUrl: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === 'api.anthropic.com'
  } catch {
    return false
  }
}

function sanitizeHeaderValue(value: string | undefined): string {
  const trimmed = value?.trim() ?? ''
  return trimmed && SAFE_HEADER_VALUE_RE.test(trimmed) ? trimmed : ''
}

export type BuiltAuthHeaders = {
  headers: Record<string, string>
  /** True when both `x-api-key` and `Authorization: Bearer` were sent (eligible for 401 auto-learning). */
  sentDualAnthropicAuth: boolean
}

/** Merges `extraHeaders` with `authHeaders`, stripping auth headers and colliding keys case-insensitively. */
export function mergeUpstreamHeaders(
  extraHeaders: Record<string, string> | undefined,
  authHeaders: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {}
  const authKeys = new Set(Object.keys(authHeaders).map((k) => k.toLowerCase()))
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      const lower = k.toLowerCase()
      if (AUTH_HEADER_NAMES.has(lower) || authKeys.has(lower)) {
        continue
      }
      const cleanVal = sanitizeHeaderValue(v)
      if (cleanVal) {
        out[lower] = cleanVal
      }
    }
  }
  for (const [k, v] of Object.entries(authHeaders)) {
    out[k.toLowerCase()] = v
  }
  return out
}

/** Builds protocol-appropriate upstream auth headers with strict HTTP field-value sanitization. */
export function buildUpstreamAuthHeaders(params: {
  protocol: ModelFabricProtocol
  baseUrl: string
  authHeaderMode: ModelFabricAuthMode
  learnedAuthHeader?: ModelFabricLearnedAuthMode
  overrideSingleAuth?: ModelFabricLearnedAuthMode
  apiKey: string | null
  anthropicVersion?: string
  anthropicBeta?: string
}): BuiltAuthHeaders {
  const headers: Record<string, string> = {}
  if (params.protocol === 'anthropic-messages') {
    headers['anthropic-version'] =
      sanitizeHeaderValue(params.anthropicVersion) || DEFAULT_ANTHROPIC_VERSION
    const beta = sanitizeHeaderValue(params.anthropicBeta)
    if (beta) {
      headers['anthropic-beta'] = beta
    }
  }

  const key = sanitizeHeaderValue(params.apiKey ?? undefined)
  if (!key || params.authHeaderMode === 'none') {
    return { headers, sentDualAnthropicAuth: false }
  }

  if (params.overrideSingleAuth) {
    if (params.overrideSingleAuth === 'x-api-key') {
      headers['x-api-key'] = key
    } else {
      headers.authorization = `Bearer ${key}`
    }
    return { headers, sentDualAnthropicAuth: false }
  }

  const effectiveMode =
    params.protocol === 'anthropic-messages' &&
    params.authHeaderMode === 'auto' &&
    params.learnedAuthHeader
      ? params.learnedAuthHeader
      : params.authHeaderMode

  if (effectiveMode === 'x-api-key') {
    headers['x-api-key'] = key
    return { headers, sentDualAnthropicAuth: false }
  }
  if (effectiveMode === 'bearer') {
    headers.authorization = `Bearer ${key}`
    return { headers, sentDualAnthropicAuth: false }
  }
  if (effectiveMode === 'x-goog-api-key') {
    headers['x-goog-api-key'] = key
    return { headers, sentDualAnthropicAuth: false }
  }

  if (params.protocol === 'gemini') {
    headers['x-goog-api-key'] = key
    return { headers, sentDualAnthropicAuth: false }
  }
  if (params.protocol === 'anthropic-messages') {
    if (isOfficialAnthropicHost(params.baseUrl)) {
      headers['x-api-key'] = key
      return { headers, sentDualAnthropicAuth: false }
    }
    headers['x-api-key'] = key
    headers.authorization = `Bearer ${key}`
    return { headers, sentDualAnthropicAuth: true }
  }
  headers.authorization = `Bearer ${key}`
  return { headers, sentDualAnthropicAuth: false }
}

/** True when an upstream 401 refused simultaneous `x-api-key` and `Authorization`/`Bearer` headers. */
export function isBothAuthRefused(status: number, responseBody: string): boolean {
  if (status !== 401) {
    return false
  }
  const lower = responseBody.toLowerCase()
  if (
    !lower.includes('x-api-key') ||
    (!lower.includes('authorization') && !lower.includes('bearer'))
  ) {
    return false
  }
  return BOTH_AUTH_REFUSED_PHRASES.some((phrase) => lower.includes(phrase))
}

/** Scrubs URL tokens, auth headers, and any echoed active provider secret from diagnostic text. */
export function redactSecretsFromText(text: string, secrets: readonly string[]): string {
  let result = scrubUrlSecrets(text)
  for (const secret of secrets) {
    const trimmed = secret.trim()
    if (!trimmed) {
      continue
    }
    if (trimmed.length >= 6 && result.includes(trimmed)) {
      result = result.split(trimmed).join('REDACTED')
    } else if (trimmed.length >= 3 && result.includes(trimmed)) {
      const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      result = result.replace(
        new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, 'g'),
        'REDACTED'
      )
    }
  }
  return result
}
