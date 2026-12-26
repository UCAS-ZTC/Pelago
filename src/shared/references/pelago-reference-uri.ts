// Pure URI parser, formatter, inline `@[label](pelago://kind/id)` scanner, and picker prefix parser.
import {
  PELAGO_REFERENCE_MAX_LABEL_LENGTH,
  PELAGO_REFERENCE_MAX_URI_LENGTH,
  PELAGO_REFERENCE_SCHEME,
  isPelagoReferenceKind,
  pelagoKindForPrefix,
  type PelagoReferenceKind
} from './pelago-reference-kinds'

export type PelagoReferenceUri = {
  readonly kind: PelagoReferenceKind
  /** Decoded kind-scoped identity; multi-segment ids join with '/'. */
  readonly id: string
  /** Decoded non-empty path segments after the kind host. */
  readonly segments: readonly string[]
  /** Canonical serialized `pelago://<kind>/<encoded...>` URI. */
  readonly uri: string
}

export type PelagoInlineReference = {
  readonly label: string
  readonly uri: string
  readonly ref: PelagoReferenceUri
  readonly start: number
  readonly end: number
}

const UNSAFE_URI_CHARS_RE = /[()!'*]/g
const INLINE_TOKEN_RE = /^@\[([^\]\r\n]{1,200})\]\((pelago:\/\/[^\s()]+)\)/
const PICKER_COLON_RE = /[:\uFF1A]/

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    UNSAFE_URI_CHARS_RE,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

function hasUnsafeControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code < 32 || code === 127) {
      return true
    }
  }
  return false
}

export function isPelagoReferenceUri(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().toLowerCase().startsWith(PELAGO_REFERENCE_SCHEME)
}

/** Builds a canonical `pelago://<kind>/<segments...>` URI with URI-safe segment encoding. */
export function formatPelagoReferenceUri(kind: PelagoReferenceKind, ...segments: string[]): string {
  const parts = segments
    .filter((segment) => typeof segment === 'string' && segment.length > 0)
    .map(encodeSegment)
  return `${PELAGO_REFERENCE_SCHEME}${kind}/${parts.join('/')}`
}

/** Formats a workspace file URI by splitting relative path segments cleanly. */
export function formatPelagoFileReferenceUri(workspaceId: string, relPath: string): string {
  const pathSegments = relPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.')
  return formatPelagoReferenceUri('file', workspaceId, ...pathSegments)
}

/**
 * Parses a `pelago://<kind>/<id>` URI. Returns `null` for non-reference deep links
 * (e.g. `pelago://pair?...`), unknown kinds, empty ids, or control-character/traversal segments.
 */
export function parsePelagoReferenceUri(raw: string | null | undefined): PelagoReferenceUri | null {
  if (!raw || typeof raw !== 'string' || raw.length > PELAGO_REFERENCE_MAX_URI_LENGTH) {
    return null
  }
  const trimmed = raw.trim()
  if (!isPelagoReferenceUri(trimmed)) {
    return null
  }
  const rest = trimmed.slice(PELAGO_REFERENCE_SCHEME.length)
  const hashIdx = rest.indexOf('#')
  const queryIdx = rest.indexOf('?')
  const cut = Math.min(
    hashIdx === -1 ? rest.length : hashIdx,
    queryIdx === -1 ? rest.length : queryIdx
  )
  const pathOnly = rest.slice(0, cut)
  const rawParts = pathOnly.split('/')
  const host = (rawParts.shift() ?? '').toLowerCase()
  if (!isPelagoReferenceKind(host)) {
    return null
  }
  const segments = rawParts.filter((s) => s.length > 0).map(decodeSegment)
  if (segments.length === 0) {
    return null
  }
  for (const seg of segments) {
    if (!seg || hasUnsafeControlChars(seg)) {
      return null
    }
    if (host === 'file' && (seg === '..' || seg.includes('\\') || seg.includes('/'))) {
      return null
    }
  }
  if (host !== 'file' && host !== 'chat' && host !== 'pr' && segments.length > 2) {
    return null
  }
  const id = segments.join('/')
  return {
    kind: host,
    id,
    segments,
    uri: formatPelagoReferenceUri(host, ...segments)
  }
}

export function splitPelagoFileReferenceId(id: string): { workspaceId: string; relPath: string } {
  const slash = id.indexOf('/')
  if (slash === -1) {
    return { workspaceId: id, relPath: '' }
  }
  return { workspaceId: id.slice(0, slash), relPath: id.slice(slash + 1) }
}

/** Sanitizes a display label so it cannot break `@[label](pelago://...)` token grammar. */
export function sanitizePelagoReferenceLabel(input: string | null | undefined): string {
  const cleaned = (input ?? '')
    .replace(/[[\]()]/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) {
    return 'reference'
  }
  return cleaned.length > PELAGO_REFERENCE_MAX_LABEL_LENGTH
    ? `${cleaned.slice(0, PELAGO_REFERENCE_MAX_LABEL_LENGTH - 1).trimEnd()}\u2026`
    : cleaned
}

export function formatPelagoInlineReference(label: string, uri: string): string {
  return `@[${sanitizePelagoReferenceLabel(label)}](${uri})`
}

/** Reads one materialized `@[label](pelago://kind/id)` token starting at `index`, or null. */
export function matchPelagoInlineReferenceAt(
  text: string,
  index: number
): PelagoInlineReference | null {
  if (text.charCodeAt(index) !== 64) {
    return null
  }
  const match = INLINE_TOKEN_RE.exec(text.slice(index, index + PELAGO_REFERENCE_MAX_URI_LENGTH + 256))
  if (!match) {
    return null
  }
  const ref = parsePelagoReferenceUri(match[2])
  if (!ref) {
    return null
  }
  return {
    label: match[1]!,
    uri: ref.uri,
    ref,
    start: index,
    end: index + match[0].length
  }
}

/** Extracts all valid `pelago://` inline reference tokens in document order. */
export function extractPelagoInlineReferences(text: string | null | undefined): PelagoInlineReference[] {
  if (!text) {
    return []
  }
  const out: PelagoInlineReference[] = []
  let i = 0
  while (i < text.length) {
    const at = text.indexOf('@', i)
    if (at === -1) {
      break
    }
    const token = matchPelagoInlineReferenceAt(text, at)
    if (token) {
      out.push(token)
      i = token.end
    } else {
      i = at + 1
    }
  }
  return out
}

/** Unique canonical `pelago://` URIs in first-seen order. */
export function extractPelagoReferenceUris(text: string | null | undefined): string[] {
  const seen = new Set<string>()
  for (const token of extractPelagoInlineReferences(text)) {
    seen.add(token.ref.uri)
  }
  return [...seen]
}

/** Splits arbitrary text into alternating plain strings and `PelagoInlineReference` tokens. */
export function splitPelagoInlineReferences(
  text: string
): (string | PelagoInlineReference)[] {
  const tokens = extractPelagoInlineReferences(text)
  if (tokens.length === 0) {
    return text ? [text] : []
  }
  const parts: (string | PelagoInlineReference)[] = []
  let cursor = 0
  for (const token of tokens) {
    if (token.start > cursor) {
      parts.push(text.slice(cursor, token.start))
    }
    parts.push(token)
    cursor = token.end
  }
  if (cursor < text.length) {
    parts.push(text.slice(cursor))
  }
  return parts
}

/** Parses `@kind:query` (ASCII `:` or CJK full-width `\uFF1A`) into `{ kind, query }`. */
export function parsePelagoPickerQuery(raw: string): {
  kind: PelagoReferenceKind | null
  query: string
} {
  const colonIdx = raw.search(PICKER_COLON_RE)
  if (colonIdx > 0 && colonIdx <= 24) {
    const prefix = raw.slice(0, colonIdx).trim()
    const kind = prefix ? pelagoKindForPrefix(prefix) : null
    if (kind) {
      return { kind, query: raw.slice(colonIdx + 1).trim() }
    }
  }
  return { kind: null, query: raw.trim() }
}
