// Reply evaluation and HTTP error classification rules for on-demand vision capability probes.
import { isContextWindowOverflowError } from './pelago-direct-error-recovery'
import type { VisionProbeColor } from './pelago-direct-vision-png'

const COLOR_WORD_RE = /\b(red|green|blue)\b/gi

const INCONCLUSIVE_ERROR_CODES: ReadonlySet<string> = new Set([
  'no_active_keys',
  'provider_unavailable',
  'service_closed',
  'upstream_timeout',
  'upstream_network_error',
  'upstream_address_blocked',
  'upstream_html_response',
  'upstream_dispatch_error'
])

const INCONCLUSIVE_4XX_STATUSES: ReadonlySet<number> = new Set([401, 402, 403, 404, 408, 429])

const IMAGE_REJECTED_MESSAGE_RE =
  /(?:\b(?:image(?:s|_url|s?_input)?|vision|multimodal|multi-modal|modalit(?:y|ies)|content[_\s-]?type|media[_\s-]?type|input_image|inline_data|picture|visual)\b.*\b(?:not\s+supported|unsupported|invalid|cannot|can't|does\s+not\s+support|doesn't\s+support|only\s+text|text[- ]only|not\s+allowed|disallowed|forbidden|rejected|unknown\s+variant|not\s+accept)\b|\b(?:not\s+supported|unsupported|does\s+not\s+support|doesn't\s+support|only\s+text|text[- ]only|cannot\s+(?:read|process|accept|handle)|unknown\s+variant)\b.*\b(?:image(?:s|_url|s?_input)?|vision|multimodal|multi-modal|modalit(?:y|ies)|content[_\s-]?type|media[_\s-]?type|input_image|inline_data)\b|\b(?:image_url|input_image|inline_data)\b|\b(?:unsupported\s+(?:content|media)\s+type|invalid\s+content[_\s-]?type)\b|\bcontent\b.*\b(?:expected\s+a?\s*string|must\s+be\s+a?\s*string)\b|\b(?:expected\s+a?\s*string|must\s+be\s+a?\s*string)\b.*\bcontent\b)/i

/** Checks whether a probe reply mentions ONLY the expected color word. An empty reply says nothing about
 *  seeing: a model may have spent its limit on thinking, or a filter may have dropped the answer. */
export function evaluateVisionProbeReply(
  text: string,
  expectedColor: VisionProbeColor
): 'correct' | 'wrong_or_ambiguous' | 'inconclusive' {
  if (!text.trim()) {
    return 'inconclusive'
  }
  const matched = new Set<string>()
  for (const match of text.matchAll(COLOR_WORD_RE)) {
    const word = match[1]?.toLowerCase()
    if (word) {
      matched.add(word)
    }
  }
  return matched.size === 1 && matched.has(expectedColor) ? 'correct' : 'wrong_or_ambiguous'
}

/** Classifies an in-process dispatch error as explicit 4xx image rejection vs inconclusive. */
export function classifyVisionProbeError(error: unknown): 'unsupported' | 'inconclusive' {
  if (!error || typeof error !== 'object') {
    return 'inconclusive'
  }
  const rec = error as {
    name?: unknown
    status?: unknown
    statusCode?: unknown
    code?: unknown
    message?: unknown
  }
  if (rec.name === 'AbortError' || rec.name === 'TimeoutError') {
    return 'inconclusive'
  }
  if (typeof rec.code === 'string' && INCONCLUSIVE_ERROR_CODES.has(rec.code)) {
    return 'inconclusive'
  }
  const status =
    typeof rec.status === 'number'
      ? rec.status
      : typeof rec.statusCode === 'number'
        ? rec.statusCode
        : null
  if (status === null || status < 400 || status >= 500 || INCONCLUSIVE_4XX_STATUSES.has(status)) {
    return 'inconclusive'
  }
  if (isContextWindowOverflowError(error)) {
    return 'inconclusive'
  }
  const message = typeof rec.message === 'string' ? rec.message : ''
  return IMAGE_REJECTED_MESSAGE_RE.test(message) ? 'unsupported' : 'inconclusive'
}
