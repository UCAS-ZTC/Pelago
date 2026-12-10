// Boundary-aware document chunker (Markdown headings, paragraphs, CJK/Latin sentences, UTF-16 surrogate-safe).
import { PELAGO_ARTIFACT_MAX_CHUNKS } from '../../shared/ztc-bots/pelago-verified-artifact-contract'

export const DEFAULT_CHUNK_MAX_CHARS = 3_500
export const DEFAULT_CHUNK_OVERLAP_CHARS = 250

export type DocumentChunk = {
  chunkIndex: number
  /** Inclusive UTF-16 offset in the full raw document. */
  baseCharOffset: number
  /** Exclusive UTF-16 offset in the full raw document. */
  endCharOffset: number
  text: string
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

/** Moves an offset off the middle of a UTF-16 surrogate pair without moving backward past `floor`. */
function alignOffSurrogatePair(text: string, offset: number, floor = 0): number {
  const clamped = Math.max(floor, Math.min(text.length, offset))
  if (
    clamped > floor &&
    clamped < text.length &&
    isHighSurrogate(text.charCodeAt(clamped - 1)) &&
    isLowSurrogate(text.charCodeAt(clamped))
  ) {
    return clamped - 1
  }
  return clamped
}

function findPreferredBreak(text: string, start: number, idealEnd: number): number {
  const minBreak = start + Math.floor((idealEnd - start) * 0.55)
  const slice = text.slice(minBreak, idealEnd)

  // 1. Prefer Markdown heading boundary (`\n# `).
  const headingMatch = slice.lastIndexOf('\n#')
  if (headingMatch > 0) {
    return alignOffSurrogatePair(text, minBreak + headingMatch + 1, start + 1)
  }

  // 2. Prefer blank-line paragraph break (`\n\n` or `\r\n\r\n`).
  const paraLf = slice.lastIndexOf('\n\n')
  const paraCrlf = slice.lastIndexOf('\r\n\r\n')
  const paraPos = Math.max(paraLf !== -1 ? paraLf + 2 : -1, paraCrlf !== -1 ? paraCrlf + 4 : -1)
  if (paraPos > 0) {
    return alignOffSurrogatePair(text, minBreak + paraPos, start + 1)
  }

  // 3. Prefer CJK / Latin sentence terminator.
  let bestSentenceEnd = -1
  for (let i = slice.length - 1; i >= 0; i -= 1) {
    const ch = slice[i]
    if (ch === '。' || ch === '！' || ch === '？' || ch === '；') {
      bestSentenceEnd = i + 1
      break
    }
    if (ch === '.' || ch === '!' || ch === '?') {
      const next = slice[i + 1]
      if (!next || next === ' ' || next === '\n' || next === '\r' || next === '\t') {
        bestSentenceEnd = i + 1
        break
      }
    }
  }
  if (bestSentenceEnd > 0) {
    return alignOffSurrogatePair(text, minBreak + bestSentenceEnd, start + 1)
  }

  // 4. Fallback to line break or ASCII space.
  const nl = slice.lastIndexOf('\n')
  if (nl > 0) {
    return alignOffSurrogatePair(text, minBreak + nl + 1, start + 1)
  }
  const space = slice.lastIndexOf(' ')
  if (space > 0) {
    return alignOffSurrogatePair(text, minBreak + space + 1, start + 1)
  }

  return alignOffSurrogatePair(text, idealEnd, start + 1)
}

/** Splits a document into boundary-aligned chunks preserving exact UTF-16 global offsets. */
export function chunkDocumentByBoundary(
  text: string,
  options: { maxChars?: number; overlapChars?: number; maxChunks?: number } = {}
): DocumentChunk[] {
  if (!text) {
    return []
  }
  const requestedMaxChars = Math.max(400, Math.floor(options.maxChars ?? DEFAULT_CHUNK_MAX_CHARS))
  const maxChunks = Math.max(
    1,
    Math.min(
      PELAGO_ARTIFACT_MAX_CHUNKS,
      Math.floor(options.maxChunks ?? PELAGO_ARTIFACT_MAX_CHUNKS)
    )
  )
  // Scale chunk window dynamically when callers omit `maxChars` so 128–512 KiB docs are never silently truncated.
  const scaledMinChars =
    options.maxChars === undefined && text.length > maxChunks * requestedMaxChars * 0.75
      ? Math.ceil(text.length / Math.max(1, maxChunks - 2)) + DEFAULT_CHUNK_OVERLAP_CHARS
      : requestedMaxChars
  const maxChars = Math.max(requestedMaxChars, scaledMinChars)
  const overlapChars = Math.max(
    0,
    Math.min(
      Math.floor(maxChars * 0.25),
      Math.floor(options.overlapChars ?? DEFAULT_CHUNK_OVERLAP_CHARS)
    )
  )

  if (text.length <= maxChars) {
    return [{ chunkIndex: 0, baseCharOffset: 0, endCharOffset: text.length, text }]
  }

  const chunks: DocumentChunk[] = []
  let start = 0
  while (start < text.length && chunks.length < maxChunks) {
    const idealEnd = Math.min(text.length, start + maxChars)
    const end = idealEnd >= text.length ? text.length : findPreferredBreak(text, start, idealEnd)
    const safeEnd = end > start ? end : alignOffSurrogatePair(text, idealEnd, start + 1)
    chunks.push({
      chunkIndex: chunks.length,
      baseCharOffset: start,
      endCharOffset: safeEnd,
      text: text.slice(start, safeEnd)
    })
    if (safeEnd >= text.length) {
      break
    }
    const nextRawStart = Math.max(start + 1, safeEnd - overlapChars)
    start = alignOffSurrogatePair(text, nextRawStart, start + 1)
  }
  return chunks
}
