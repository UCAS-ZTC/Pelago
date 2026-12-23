// Telegram HTML formatting, balanced fence-aware 4096-char chunking & 64-byte callback guard.
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

export const TELEGRAM_MAX_MESSAGE_CHARS = 4096
export const TELEGRAM_MAX_CAPTION_CHARS = 1024
export const TELEGRAM_SAFE_CHUNK_CHARS = 3900
export const TELEGRAM_MAX_CALLBACK_BYTES = 64

export function escapeTelegramHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

const MARKDOWN_LINK_RE = /\[([^\]\n]+)\]\((https?:\/\/[^\s)<>"]+)\)/g

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function formatTelegramTextRun(text: string, allowBold: boolean): string {
  const escaped = escapeTelegramHtml(text)
  return allowBold ? escaped.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>') : escaped
}

function formatTelegramInline(segment: string, allowBold: boolean): string {
  const out: string[] = []
  for (const part of segment.split(/(`[^`\n]+`)/g)) {
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      out.push(`<code>${escapeTelegramHtml(part.slice(1, -1))}</code>`)
      continue
    }
    let lastIndex = 0
    MARKDOWN_LINK_RE.lastIndex = 0
    let match = MARKDOWN_LINK_RE.exec(part)
    while (match !== null) {
      if (match.index > lastIndex) {
        out.push(formatTelegramTextRun(part.slice(lastIndex, match.index), allowBold))
      }
      const label = match[1]!
      const href = match[2]!
      if (isSafeHttpUrl(href)) {
        out.push(
          `<a href="${escapeTelegramHtml(href)}">${formatTelegramTextRun(label, allowBold)}</a>`
        )
      } else {
        out.push(formatTelegramTextRun(match[0], allowBold))
      }
      lastIndex = match.index + match[0].length
      match = MARKDOWN_LINK_RE.exec(part)
    }
    if (lastIndex < part.length) {
      out.push(formatTelegramTextRun(part.slice(lastIndex), allowBold))
    }
  }
  return out.join('')
}

function formatTelegramProseBlock(block: string): string {
  return block
    .split('\n')
    .map((line) => {
      const heading = /^\s*#{1,6}\s+(.+?)\s*#*$/.exec(line)
      if (heading) {
        const cleanHeading = heading[1]!.replace(/\*\*([^*\n]+)\*\*/g, '$1')
        return `<b>${formatTelegramInline(cleanHeading, false)}</b>`
      }
      const bullet = /^(\s*)[-*]\s+(.+)$/.exec(line)
      if (bullet) {
        return `${bullet[1]}• ${formatTelegramInline(bullet[2]!, true)}`
      }
      return formatTelegramInline(line, true)
    })
    .join('\n')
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
    out.push(formatTelegramProseBlock(part))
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
      if (nl >= Math.floor(fitted.length * 0.4) && render(rest.slice(0, nl + 1)).length <= maxHtmlChars) {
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

/** Formats a Telegram media caption into guaranteed-valid HTML strictly <= 1024 UTF-16 code units. */
export function formatTelegramCaptionHtml(
  caption: string,
  maxHtmlChars: number = TELEGRAM_MAX_CAPTION_CHARS
): string {
  const normalized = caption.trim()
  if (!normalized) {
    return ''
  }
  const limit = Math.max(64, Math.min(maxHtmlChars, TELEGRAM_MAX_CAPTION_CHARS))
  const fullHtml = markdownToTelegramHtml(normalized)
  if (fullHtml.length <= limit) {
    return fullHtml
  }
  const fitted = fitRawToHtmlBudget(normalized, (s) => markdownToTelegramHtml(`${s}…`), limit)
  const rendered = markdownToTelegramHtml(`${fitted.trimEnd()}…`)
  if (rendered.length <= limit) {
    return rendered
  }
  const plainFit = fitRawToHtmlBudget(normalized, escapeTelegramHtml, limit)
  return escapeTelegramHtml(plainFit)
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
