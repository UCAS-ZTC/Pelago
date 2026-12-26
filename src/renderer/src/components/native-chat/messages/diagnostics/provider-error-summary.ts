// Progressive disclosure classifier turning raw HTTP/JSON/HTML/stacktrace provider errors into a calm summary.
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import {
  classifyProviderError,
  scrubProviderErrorSecrets,
  type ProviderErrorCategory
} from './provider-error-classification'

export { scrubProviderErrorSecrets, type ProviderErrorCategory }

export const PROVIDER_ERROR_HEADLINE_MAX_CHARS = 120

export type FoldedProviderError = {
  /** Crisp localized headline shown by default. */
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

function looksLikeStacktrace(raw: string): boolean {
  return /\n\s+at\s+[^\n]+/.test(raw)
}

/**
 * Turns a raw provider / HTTP / JSON / HTML / stacktrace error into a crisp summary
 * plus scrubbed optional raw details tucked behind a one-click disclosure toggle.
 */
export function foldProviderError(
  rawText: string,
  extraDetail?: string | null,
  t: Translate = translate
): FoldedProviderError {
  const primary = scrubProviderErrorSecrets(rawText.trim())
  const extra = scrubProviderErrorSecrets(extraDetail?.trim() ?? '')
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
