// Translates common Electron IPC, Node.js network, HTTP, and RPC errors into readable localized UI messages.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { displayIpcErrorMessage } from '@/runtime/errors/ipc-error'
import { sanitizePelagoUserText } from '../../../shared/i18n/pelago-brand-copy'
import {
  PELAGO_SYSTEM_NOTE_KEY,
  PELAGO_SYSTEM_NOTE_WORDS,
  readPelagoSystemNote
} from '../../../shared/ztc-bots/pelago-system-note'

type ErrorPatternRule = {
  matches: (lower: string) => boolean
  key: string
  fallback: string
}

const HTTP_STATUS_401_RE = /\b(?:http(?:\/[\d.]+)?|status(?:\s*code)?|code|error)\D{0,6}401\b/
const HTTP_STATUS_403_RE = /\b(?:http(?:\/[\d.]+)?|status(?:\s*code)?|code|error)\D{0,6}403\b/
const HTTP_STATUS_429_RE = /\b(?:http(?:\/[\d.]+)?|status(?:\s*code)?|code|error)\D{0,6}429\b/

const ERROR_PATTERN_RULES: readonly ErrorPatternRule[] = [
  {
    matches: (lower) => lower.includes('econnrefused'),
    key: 'pelago.errors.connectionRefused',
    fallback: 'Connection refused. Verify the target service is running and reachable.'
  },
  {
    matches: (lower) =>
      lower.includes('etimedout') ||
      lower.includes('timed out') ||
      lower.includes('timeout') ||
      lower.includes('aborterror') ||
      lower.includes('the operation was aborted'),
    key: 'pelago.errors.timeout',
    fallback: 'The request timed out. Check network connectivity and try again.'
  },
  {
    matches: (lower) => lower.includes('enotfound') || lower.includes('eai_again'),
    key: 'pelago.errors.hostNotFound',
    fallback: 'Host address could not be resolved. Check the URL or proxy settings.'
  },
  {
    matches: (lower) =>
      lower.includes('econnreset') ||
      lower.includes('socket hang up') ||
      lower.includes('ehostunreach') ||
      lower.includes('enetunreach') ||
      lower.includes('epipe') ||
      lower.includes('fetch failed'),
    key: 'pelago.errors.networkError',
    fallback: 'Network connection interrupted. Check your network or proxy settings and try again.'
  },
  {
    matches: (lower) => lower.includes('eaddrinuse') || lower.includes('address already in use'),
    key: 'pelago.errors.portInUse',
    fallback: 'The port is already in use by another process.'
  },
  {
    matches: (lower) =>
      lower.includes('rate_limit') ||
      lower.includes('rate limit') ||
      lower.includes('too many requests') ||
      HTTP_STATUS_429_RE.test(lower),
    key: 'pelago.errors.rateLimited',
    fallback: 'Rate limit exceeded. Wait a moment and try again.'
  },
  {
    matches: (lower) =>
      lower.includes('unauthorized') ||
      lower.includes('invalid_token') ||
      lower.includes('invalid token') ||
      lower.includes('invalid_api_key') ||
      lower.includes('authentication failed') ||
      HTTP_STATUS_401_RE.test(lower),
    key: 'pelago.errors.unauthorized',
    fallback: 'Authentication failed. Check your credentials or token and try again.'
  },
  {
    matches: (lower) =>
      lower.includes('forbidden') ||
      lower.includes('permission_denied') ||
      lower.includes('permission denied') ||
      lower.includes('eacces') ||
      lower.includes('eperm') ||
      HTTP_STATUS_403_RE.test(lower),
    key: 'pelago.errors.forbidden',
    fallback: 'Permission denied. Check access permissions for this resource.'
  },
  {
    matches: (lower) => lower.includes('invalid_argument') || lower.includes('invalid argument'),
    key: 'pelago.errors.invalidArgument',
    fallback: 'Invalid parameter provided. Check your configuration and try again.'
  },
  {
    matches: (lower) => lower.includes('enoent') || lower.includes('no such file or directory'),
    key: 'pelago.errors.notFound',
    fallback: 'Target file or resource was not found.'
  },
  {
    matches: (lower) =>
      lower.includes('self_signed_cert') ||
      lower.includes('unable_to_verify_leaf_signature') ||
      lower.includes('cert_has_expired') ||
      lower.includes('err_tls_') ||
      lower.includes('ssl certificate'),
    key: 'pelago.errors.tlsError',
    fallback: 'TLS/SSL certificate verification failed. Check the endpoint URL or system proxy.'
  }
]

function extractRawErrorMessage(error: unknown): string {
  if (error === null || error === undefined) {
    return ''
  }
  if (typeof error === 'string') {
    return error.trim()
  }
  if (error instanceof Error) {
    return error.message.trim()
  }
  if (typeof error === 'object') {
    if ('message' in error && typeof error.message === 'string') {
      return error.message.trim()
    }
    return ''
  }
  if (typeof error === 'number' || typeof error === 'boolean' || typeof error === 'bigint') {
    return String(error)
  }
  return ''
}

/** Formats an IPC/Node/RPC error into a clean, localized, brand-safe message for UI banners and toasts. */
export function formatPelagoUiError(
  error: unknown,
  t: Translate = translate,
  fallback?: string
): string {
  const raw = extractRawErrorMessage(error)
  if (!raw) {
    return fallback ? sanitizePelagoUserText(fallback) : ''
  }
  const cleaned = sanitizePelagoUserText(displayIpcErrorMessage(raw, t) ?? raw).trim()
  if (!cleaned) {
    return fallback ? sanitizePelagoUserText(fallback) : ''
  }
  const note = readPelagoSystemNote(cleaned)
  if (note) {
    return t(`${PELAGO_SYSTEM_NOTE_KEY}.${note.id}`, PELAGO_SYSTEM_NOTE_WORDS[note.id][0], note.params)
  }
  const lower = cleaned.toLowerCase()
  for (const rule of ERROR_PATTERN_RULES) {
    if (rule.matches(lower)) {
      return t(rule.key, rule.fallback)
    }
  }
  return cleaned
}
