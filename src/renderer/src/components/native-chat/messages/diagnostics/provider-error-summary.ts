// Progressive disclosure classifier turning raw HTTP/JSON/HTML/stacktrace provider errors into a calm 1-line summary.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export const PROVIDER_ERROR_HEADLINE_MAX_CHARS = 120

export type ProviderErrorCategory =
  | 'rate-limit'
  | 'overloaded'
  | 'auth'
  | 'quota'
  | 'model-not-found'
  | 'context-limit'
  | 'timeout'
  | 'network'
  | 'upstream-5xx'
  | 'html-response'
  | 'generic'

export type FoldedProviderError = {
  /** Crisp single-line localized headline shown by default. */
  headline: string
  /** Raw multi-line/structured diagnostic text hidden under "Show details", or null if already concise. */
  details: string | null
  category: ProviderErrorCategory
  suggestRetry: boolean
  suggestModelRouting: boolean
}

function truncateHeadline(value: string): string {
  const firstLine = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0)
  const clean = (firstLine ?? value).replace(/\s+/g, ' ').trim()
  const chars = Array.from(clean)
  if (chars.length <= PROVIDER_ERROR_HEADLINE_MAX_CHARS) {
    return clean
  }
  return `${chars
    .slice(0, PROVIDER_ERROR_HEADLINE_MAX_CHARS - 1)
    .join('')
    .trimEnd()}…`
}

function extractEmbeddedJsonMessage(raw: string): string | null {
  const start = raw.indexOf('{')
  if (start === -1) {
    return null
  }
  const slice = raw.slice(start)
  const end = slice.lastIndexOf('}')
  if (end <= 0) {
    return null
  }
  try {
    const parsed = JSON.parse(slice.slice(0, end + 1)) as Record<string, unknown>
    const err = parsed.error
    if (err && typeof err === 'object' && !Array.isArray(err)) {
      const errObj = err as Record<string, unknown>
      if (typeof errObj.message === 'string' && errObj.message.trim()) {
        return errObj.message.trim()
      }
      if (typeof errObj.type === 'string' && errObj.type.trim()) {
        return errObj.type.trim()
      }
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim()
    }
    if (typeof err === 'string' && err.trim()) {
      return err.trim()
    }
  } catch {
    return null
  }
  return null
}

function looksLikeHtmlError(raw: string): boolean {
  return /<!doctype\s+html|<html\b|<head\b|<body\b|<title>[^<]*<\/title>/i.test(raw)
}

function looksLikeStacktrace(raw: string): boolean {
  return /\n\s+at\s+[^\n]+/.test(raw)
}

type Classification = {
  category: ProviderErrorCategory
  headline: string
  suggestRetry: boolean
  suggestModelRouting: boolean
}

type ClassificationRule = {
  category: ProviderErrorCategory
  key: string
  fallback: string
  suggestRetry: boolean
  suggestModelRouting: boolean
  matches: (text: string, lower: string) => boolean
}

const CLASSIFICATION_RULES: readonly ClassificationRule[] = [
  {
    category: 'html-response',
    key: 'pelago.uxGuards.errorHtmlResponse',
    fallback:
      'Upstream returned an HTML page instead of API JSON — check Base URL in Model Routing Center.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (text) => looksLikeHtmlError(text)
  },
  {
    category: 'rate-limit',
    key: 'pelago.uxGuards.errorRateLimit',
    fallback: 'Rate limit reached — retry in a moment or switch route in Model Routing Center.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('rate_limit') ||
      l.includes('rate limit') ||
      l.includes('too many requests') ||
      /\b(?:http|status)\s*429\b|\b429\b/.test(l)
  },
  {
    category: 'overloaded',
    key: 'pelago.uxGuards.errorOverloaded',
    fallback: 'The model provider is temporarily overloaded — retry shortly.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (_t, l) => l.includes('overloaded') || /\b529\b/.test(l)
  },
  {
    category: 'auth',
    key: 'pelago.uxGuards.errorAuth',
    fallback: 'Authentication failed — check your API key in Model Routing Center.',
    suggestRetry: false,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('invalid_api_key') ||
      l.includes('invalid x-api-key') ||
      l.includes('incorrect api key') ||
      l.includes('authentication_error') ||
      l.includes('unauthorized') ||
      /\b(?:http|status)\s*40[13]\b/.test(l)
  },
  {
    category: 'quota',
    key: 'pelago.uxGuards.errorQuota',
    fallback: 'Provider quota or balance exhausted — check Model Routing Center.',
    suggestRetry: false,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('insufficient_quota') ||
      l.includes('insufficient_balance') ||
      l.includes('credit balance is too low') ||
      l.includes('billing') ||
      /\b(?:http|status)\s*402\b/.test(l)
  },
  {
    category: 'model-not-found',
    key: 'pelago.uxGuards.errorModelNotFound',
    fallback: 'Model not found — verify the model ID in Model Routing Center.',
    suggestRetry: false,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('model_not_found') ||
      l.includes('does not exist') ||
      l.includes('unknown model') ||
      (/\b(?:http|status)\s*404\b/.test(l) && l.includes('model'))
  },
  {
    category: 'context-limit',
    key: 'pelago.uxGuards.errorContextLimit',
    fallback: "Conversation exceeded the model's context limit.",
    suggestRetry: false,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('context_length_exceeded') ||
      l.includes('maximum context length') ||
      l.includes('prompt is too long') ||
      l.includes('too many tokens')
  },
  {
    category: 'timeout',
    key: 'pelago.uxGuards.errorTimeout',
    fallback: 'The request timed out before the model provider answered.',
    suggestRetry: true,
    suggestModelRouting: false,
    matches: (_t, l) =>
      l.includes('context deadline exceeded') ||
      l.includes('timed out') ||
      l.includes('etimedout') ||
      l.includes('und_err_headers_timeout') ||
      /\btimeout\b/.test(l)
  },
  {
    category: 'network',
    key: 'pelago.uxGuards.errorNetwork',
    fallback:
      'Could not reach the model provider — check network or Base URL in Model Routing Center.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('econnrefused') ||
      l.includes('connection refused') ||
      l.includes('econnreset') ||
      l.includes('socket hang up') ||
      l.includes('enotfound') ||
      l.includes('fetch failed')
  },
  {
    category: 'upstream-5xx',
    key: 'pelago.uxGuards.errorUpstream5xx',
    fallback: 'The upstream model provider is temporarily unavailable.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('bad gateway') ||
      l.includes('service unavailable') ||
      l.includes('gateway timeout') ||
      l.includes('internal server error') ||
      /\b(?:http|status)\s*50[0234]\b/.test(l)
  }
]

function classifyProviderError(text: string, t: Translate): Classification | null {
  const lower = text.toLowerCase()
  const rule = CLASSIFICATION_RULES.find((entry) => entry.matches(text, lower))
  return rule
    ? {
        category: rule.category,
        headline: t(rule.key, rule.fallback),
        suggestRetry: rule.suggestRetry,
        suggestModelRouting: rule.suggestModelRouting
      }
    : null
}

/**
 * Turns a raw provider / HTTP / JSON / HTML / stacktrace error into a crisp single-line summary
 * plus optional raw details tucked behind a one-click disclosure toggle.
 */
export function foldProviderError(
  rawText: string,
  extraDetail?: string | null,
  t: Translate = translate
): FoldedProviderError {
  const primary = rawText.trim()
  const extra = extraDetail?.trim() ?? ''
  const combined =
    primary && extra && !primary.includes(extra) ? `${primary}\n\n${extra}` : primary || extra

  if (!combined) {
    return {
      headline: '',
      details: null,
      category: 'generic',
      suggestRetry: false,
      suggestModelRouting: false
    }
  }

  const jsonMsg = extractEmbeddedJsonMessage(combined)
  const classified = classifyProviderError(jsonMsg ? `${combined}\n${jsonMsg}` : combined, t)
  if (classified) {
    const details = combined !== classified.headline ? combined : null
    return {
      headline: truncateHeadline(classified.headline),
      details,
      category: classified.category,
      suggestRetry: classified.suggestRetry,
      suggestModelRouting: classified.suggestModelRouting
    }
  }

  if (jsonMsg) {
    const headline = truncateHeadline(jsonMsg)
    return {
      headline,
      details: combined !== headline ? combined : null,
      category: 'generic',
      suggestRetry: true,
      suggestModelRouting: false
    }
  }

  const isMultiLine = /[\r\n]/.test(combined)
  const isLong = Array.from(primary || combined).length > PROVIDER_ERROR_HEADLINE_MAX_CHARS
  if (isMultiLine || isLong || looksLikeStacktrace(combined) || Boolean(extra)) {
    const headline = truncateHeadline(primary || combined)
    return {
      headline,
      details: combined !== headline ? combined : null,
      category: 'generic',
      suggestRetry: false,
      suggestModelRouting: false
    }
  }

  return {
    headline: primary,
    details: null,
    category: 'generic',
    suggestRetry: false,
    suggestModelRouting: false
  }
}
