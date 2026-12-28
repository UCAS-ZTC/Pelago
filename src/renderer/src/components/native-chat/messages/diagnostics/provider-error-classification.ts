// Secret scrubbing and provider error classification rules used by `foldProviderError`.
import type { Translate } from '@/i18n/use-translate'
import { redactSecretLike } from '../../../../../../shared/crash-reporting/crash-report-redaction'

const SHORT_SK_TOKEN_RE = /\bsk-(?:(?:proj|ant|live|test)-)?[A-Za-z0-9_-]{12,}\b/g
const SHORT_BEARER_TOKEN_RE =
  /\b([Bb][Ee][Aa][Rr][Ee][Rr]\s+)(?=[A-Za-z0-9._~+/-]{12,})(?=\S*(?:[0-9._~+/-]|[a-z][A-Z]|[A-Z][a-z]))[A-Za-z0-9._~+/-]+/g
const LOCAL_NON_PROVIDER_PREFIX_RE =
  /^(?:enoent|eacces|eperm|git(?:\s|:)|fatal:|file\s+|path\s+|directory\s+|folder\s+|branch\s+)/i

/** Defensively scrubs leaked API keys, Bearer tokens, and secret-like substrings from raw error text. */
export function scrubProviderErrorSecrets(text: string): string {
  if (!text) {
    return text
  }
  return redactSecretLike(text)
    .replace(SHORT_SK_TOKEN_RE, '[redacted-secret]')
    .replace(SHORT_BEARER_TOKEN_RE, '$1[redacted-secret]')
}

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
  | 'runaway-tool-args'
  | 'generic'

export type ProviderErrorClassification = {
  category: ProviderErrorCategory
  headline: string
  suggestRetry: boolean
  suggestModelRouting: boolean
}

function looksLikeHtmlError(raw: string): boolean {
  return /<!doctype\s+html|<html\b|<head\b|<body\b|<title>[^<]*<\/title>/i.test(raw)
}

function looksLikeLocalNonProviderError(raw: string): boolean {
  return LOCAL_NON_PROVIDER_PREFIX_RE.test(raw.trim())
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
    category: 'runaway-tool-args',
    key: 'pelago.uxGuards.errorRunawayToolArgs',
    fallback:
      'The AI kept repeating itself, so Pelago stopped this reply. Try again or choose another model.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('runaway_tool_args') || l.includes('runaway circuit breaker')
  },
  {
    category: 'html-response',
    key: 'pelago.uxGuards.errorHtmlResponse',
    fallback:
      'This address answered with a web page, not with AI output. Check the address (Base URL) in Model Routing Center.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (text) => looksLikeHtmlError(text)
  },
  // Before the rate limit: OpenAI answers an empty account with HTTP 429 as well.
  {
    category: 'quota',
    key: 'pelago.uxGuards.errorQuota',
    fallback: 'Your account at the AI service has no credit left. Top it up there, or choose another model.',
    suggestRetry: false,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('insufficient_quota') ||
      l.includes('insufficient_balance') ||
      l.includes('credit balance is too low') ||
      l.includes('billing_hard_limit') ||
      l.includes('billing_not_active') ||
      l.includes('billing limit') ||
      l.includes('billing error') ||
      l.includes('check your billing') ||
      l.includes('payment required') ||
      /\b(?:http|status(?:\s*code)?)\s*[:=]?\s*402\b/.test(l)
  },
  {
    category: 'rate-limit',
    key: 'pelago.uxGuards.errorRateLimit',
    fallback: 'Too many requests in a short time. Try again in a moment, or choose another model.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('rate_limit') ||
      l.includes('rate limit') ||
      l.includes('too many requests') ||
      /\b(?:http|status(?:\s*code)?|error(?:\s*code)?|code)\s*[:=]?\s*429\b|\b429\s+too\s+many\s+requests\b/.test(
        l
      )
  },
  {
    category: 'overloaded',
    key: 'pelago.uxGuards.errorOverloaded',
    fallback: 'The AI service is very busy right now. Try again shortly.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('overloaded_error') ||
      l.includes('temporarily overloaded') ||
      /\b(?:provider|model|server|service|upstream|api)\b[^.\n]{0,40}\boverloaded\b/.test(l) ||
      /\b(?:http|status(?:\s*code)?|error(?:\s*code)?|code)\s*[:=]?\s*529\b/.test(l)
  },
  {
    category: 'auth',
    key: 'pelago.uxGuards.errorAuth',
    fallback: 'The AI service did not accept your API key. Check it in Model Routing Center.',
    suggestRetry: false,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('invalid_api_key') ||
      l.includes('invalid x-api-key') ||
      l.includes('incorrect api key') ||
      l.includes('authentication_error') ||
      (l.includes('unauthorized') &&
        /\b(?:api|key|token|auth|provider|upstream|http|status|401|403|model|bearer|account|openai|anthropic|gemini)\b/.test(
          l
        )) ||
      /\b(?:http|status(?:\s*code)?)\s*[:=]?\s*40[13]\b/.test(l)
  },
  {
    category: 'model-not-found',
    key: 'pelago.uxGuards.errorModelNotFound',
    fallback: 'The AI service does not know this model. Check the model name in Model Routing Center.',
    suggestRetry: false,
    suggestModelRouting: true,
    matches: (text, l) =>
      !looksLikeLocalNonProviderError(text) &&
      (l.includes('model_not_found') ||
        l.includes('unknown model') ||
        l.includes('model not found') ||
        /\b(?:the\s+)?(?:model|deployment)\b(?!\.[a-z0-9]{1,5}\b)[^.\n]{0,80}\bdoes not exist\b/.test(
          l
        ) ||
        /\bdoes not exist\b[^.\n]{0,80}\b(?:model|deployment|access to it)\b/.test(l) ||
        (/\b(?:http|status(?:\s*code)?)\s*[:=]?\s*404\b/.test(l) &&
          /\b(?:model|deployment|endpoint)\b(?!\.[a-z0-9]{1,5}\b)/.test(l)))
  },
  {
    category: 'context-limit',
    key: 'pelago.uxGuards.errorContextLimit',
    fallback: 'This chat is too long for the model. Start a new chat, or choose a model that can read more.',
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
    fallback: 'The AI service took too long to answer. Try again.',
    suggestRetry: true,
    suggestModelRouting: false,
    matches: (text, l) =>
      l.includes('context deadline exceeded') ||
      l.includes('etimedout') ||
      l.includes('und_err_headers_timeout') ||
      l.includes('gateway timeout') ||
      (!looksLikeLocalNonProviderError(text) &&
        (l.includes('timed out') ||
          /\b(?:request|upstream|provider|stream|connect|read|http)\s+timeout\b/.test(l)))
  },
  {
    category: 'network',
    key: 'pelago.uxGuards.errorNetwork',
    fallback:
      'Could not reach the AI service. Check your network and the address (Base URL) in Model Routing Center.',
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
    fallback: 'The AI service is not working right now. Try again later, or choose another model.',
    suggestRetry: true,
    suggestModelRouting: true,
    matches: (_t, l) =>
      l.includes('bad gateway') ||
      l.includes('service unavailable') ||
      l.includes('gateway timeout') ||
      l.includes('internal server error') ||
      /\b(?:http|status(?:\s*code)?)\s*[:=]?\s*50[0234]\b/.test(l)
  }
]

export function classifyProviderError(text: string, t: Translate): ProviderErrorClassification | null {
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
