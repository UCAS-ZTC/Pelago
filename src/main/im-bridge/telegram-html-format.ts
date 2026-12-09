// Telegram HTML formatting, balanced fence-aware 4096-char chunking & 64-byte callback guard.
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

export const TELEGRAM_MAX_MESSAGE_CHARS = 4096
export const TELEGRAM_SAFE_CHUNK_CHARS = 3900
export const TELEGRAM_MAX_CALLBACK_BYTES = 64

export function escapeTelegramHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

/** Converts lightweight markdown prose into guaranteed-valid Telegram HTML (never triggers 400 parse errors). */
export function markdownToTelegramHtml(input: string): string {
  const parts = input.split(/(```[\s\S]*?```)/g)
  const out: string[] = []
  for (const part of parts) {
    if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) {
      const inner = part.slice(3, -3).replace(/^[a-zA-Z0-9_+-]*\r?\n/, '')
      if (inner.trim().length > 0) {
        out.push(`<pre>${escapeTelegramHtml(inner)}</pre>`)
      }
      continue
    }
    const inlineParts = part.split(/(`[^`\n]+`)/g)
    for (const seg of inlineParts) {
      if (seg.startsWith('`') && seg.endsWith('`') && seg.length >= 2) {
        out.push(`<code>${escapeTelegramHtml(seg.slice(1, -1))}</code>`)
      } else {
        const escaped = escapeTelegramHtml(seg)
        out.push(escaped.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>'))
      }
    }
  }
  return out.join('')
}

/** Splits plain text into non-empty chunks <= `maxChars` without cutting UTF-16 surrogate pairs. */
export function splitTelegramText(
  text: string,
  maxChars: number = TELEGRAM_SAFE_CHUNK_CHARS
): string[] {
  const limit = Math.max(64, Math.min(maxChars, TELEGRAM_MAX_MESSAGE_CHARS))
  const normalized = text.trim()
  if (!normalized) {
    return []
  }
  if (normalized.length <= limit) {
    return [normalized]
  }
  const chunks: string[] = []
  let rest = normalized
  while (rest.length > limit) {
    const windowText = sliceAtCodeUnitLimit(rest, limit)
    let cut = windowText.lastIndexOf('\n\n')
    if (cut < Math.floor(limit * 0.4)) {
      cut = windowText.lastIndexOf('\n')
    }
    if (cut < Math.floor(limit * 0.4)) {
      cut = windowText.lastIndexOf(' ')
    }
    const piece = cut >= Math.floor(limit * 0.3) ? rest.slice(0, cut).trimEnd() : windowText
    chunks.push(piece)
    rest = rest.slice(piece.length).trimStart()
  }
  if (rest.length > 0) {
    chunks.push(rest)
  }
  return chunks
}

function fitRawToHtmlBudget(
  raw: string,
  render: (slice: string) => string,
  maxHtmlChars: number
): string {
  if (render(raw).length <= maxHtmlChars) {
    return raw
  }
  let lo = 1
  let hi = raw.length
  let best = sliceAtCodeUnitLimit(raw, 1)
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const candidate = sliceAtCodeUnitLimit(raw, mid)
    if (render(candidate).length <= maxHtmlChars) {
      best = candidate
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return best
}

function emitBoundedAtom(
  raw: string,
  render: (slice: string) => string,
  maxHtmlChars: number
): string[] {
  const htmlChunks: string[] = []
  let rest = raw
  while (rest.length > 0) {
    const fitted = fitRawToHtmlBudget(rest, render, maxHtmlChars)
    let cut = fitted.length
    if (cut < rest.length) {
      const nl = fitted.lastIndexOf('\n')
      if (nl >= Math.floor(fitted.length * 0.4)) {
        cut = nl + 1
      }
    }
    const slice = rest.slice(0, cut)
    const rendered = render(slice)
    if (rendered.trim().length > 0) {
      htmlChunks.push(rendered)
    }
    rest = rest.slice(cut)
  }
  return htmlChunks
}

/**
 * Formats markdown or plain text into balanced Telegram HTML chunks where EVERY chunk is non-empty,
 * preserves valid `<pre>`/`<code>`/`<b>` tags across splits, and stays <= 4096 HTML code units.
 */
export function formatTelegramHtmlChunks(
  text: string,
  options?: { markdown?: boolean; maxHtmlChars?: number }
): string[] {
  const normalized = text.trim()
  if (!normalized) {
    return []
  }
  const limit = Math.max(
    128,
    Math.min(options?.maxHtmlChars ?? TELEGRAM_MAX_MESSAGE_CHARS, TELEGRAM_MAX_MESSAGE_CHARS)
  )
  if (!options?.markdown) {
    return emitBoundedAtom(normalized, escapeTelegramHtml, limit)
  }
  const atoms: string[] = []
  for (const part of normalized.split(/(```[\s\S]*?```)/g)) {
    if (!part) {
      continue
    }
    if (part.startsWith('```') && part.endsWith('```') && part.length >= 6) {
      const inner = part.slice(3, -3).replace(/^[a-zA-Z0-9_+-]*\r?\n/, '')
      if (inner.trim().length > 0) {
        atoms.push(...emitBoundedAtom(inner, (s) => `<pre>${escapeTelegramHtml(s)}</pre>`, limit))
      }
      continue
    }
    for (const piece of splitTelegramText(part, Math.min(TELEGRAM_SAFE_CHUNK_CHARS, limit - 64))) {
      atoms.push(...emitBoundedAtom(piece, markdownToTelegramHtml, limit))
    }
  }
  const chunks: string[] = []
  let current = ''
  for (const atom of atoms) {
    if (!current) {
      current = atom
    } else if (current.length + 1 + atom.length <= limit) {
      current = `${current}\n${atom}`
    } else {
      chunks.push(current)
      current = atom
    }
  }
  if (current.trim().length > 0) {
    chunks.push(current)
  }
  return chunks
}

/** Ensures `callback_data` strictly fits Telegram's 1..64 UTF-8 byte wire limit. */
export function assertTelegramCallbackData(data: string): string {
  const byteLen = Buffer.byteLength(data, 'utf8')
  if (byteLen === 0 || byteLen > TELEGRAM_MAX_CALLBACK_BYTES) {
    throw new Error(
      `Telegram callback_data must be 1..${TELEGRAM_MAX_CALLBACK_BYTES} UTF-8 bytes (got ${byteLen}).`
    )
  }
  return data
}
