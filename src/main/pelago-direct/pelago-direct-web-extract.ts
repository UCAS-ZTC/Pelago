// Guaranteed O(N) linear-time HTML/JSON/text readability extractor for Pelago Direct `web_fetch`.
import { decodeHtmlEntities } from '../../shared/text/html-entities'
import {
  BIDI_INVISIBLE_RE,
  extractHtmlHeadMeta,
  parseHtmlTagAttrs,
  readHtmlTagName
} from './pelago-direct-web-html-scan'

export { parseHtmlTagAttrs }

const SKIP_BODY_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'embed', 'canvas', 'head'
])
const BOILERPLATE_TAGS = new Set(['nav', 'footer', 'aside', 'header'])
const BLOCK_BREAK_TAGS = new Set([
  'p', 'div', 'section', 'article', 'main', 'tr', 'table', 'ul', 'ol', 'dl', 'dt', 'dd', 'figure', 'figcaption'
])

export type ExtractedWebPage = {
  title: string
  description: string
  text: string
  truncated: boolean
  originalCharLength: number
}

function safeAbsoluteHttpUrl(rawHref: string, baseUrl: string): string | null {
  const trimmed = decodeHtmlEntities(rawHref).trim()
  if (!trimmed || /^(?:javascript|data|vbscript|file|blob):/i.test(trimmed)) {
    return null
  }
  try {
    const resolved = new URL(trimmed, baseUrl)
    if ((resolved.protocol === 'http:' || resolved.protocol === 'https:') && !resolved.username && !resolved.password) {
      return resolved.toString()
    }
  } catch {
    return null
  }
  return null
}

function compactMarkdownLines(raw: string): string {
  const out: string[] = []
  let inFence = false
  let blankStreak = 0
  for (const rawLine of raw.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (trimmed === '```') {
      inFence = !inFence
      blankStreak = 0
      out.push('```')
      continue
    }
    if (inFence) {
      out.push(rawLine.replace(/\s+$/, ''))
      continue
    }
    const line = rawLine.replace(/[ \t]+/g, ' ').trim()
    if (!line) {
      blankStreak += 1
      if (blankStreak <= 1 && out.length > 0) {
        out.push('')
      }
      continue
    }
    blankStreak = 0
    out.push(line)
  }
  return out.join('\n').trim()
}

/** Single-pass linear O(N) HTML-to-Markdown renderer (preserves `<pre>` indentation & `<T>` code literals). */
function renderHtmlLinear(
  html: string,
  baseUrl: string,
  options: { skipBoilerplate: boolean; scopeTag?: 'article' | 'main' }
): string {
  const chunks: string[] = []
  let pos = 0
  let skipDepth = 0
  let skipTag = ''
  let boilerplateDepth = 0
  let scopeDepth = 0
  let preDepth = 0
  let preBuf = ''
  let linkHref: string | null = null
  let linkBuf = ''
  const isActive = () =>
    skipDepth === 0 && boilerplateDepth === 0 && (!options.scopeTag || scopeDepth > 0)

  while (pos < html.length) {
    const lt = html.indexOf('<', pos)
    const textEnd = lt === -1 ? html.length : lt
    if (textEnd > pos && isActive()) {
      const decoded = decodeHtmlEntities(html.slice(pos, textEnd)).replace(BIDI_INVISIBLE_RE, '')
      if (preDepth > 0) {
        preBuf += decoded
      } else if (linkHref !== null) {
        linkBuf += decoded
      } else {
        chunks.push(decoded)
      }
    }
    if (lt === -1) {
      break
    }
    if (html.startsWith('<!--', lt)) {
      const endC = html.indexOf('-->', lt + 4)
      pos = endC === -1 ? html.length : endC + 3
      continue
    }
    const gt = html.indexOf('>', lt + 1)
    if (gt === -1) {
      break
    }
    const rawTag = html.slice(lt + 1, gt)
    const { closing, name, selfClosing } = readHtmlTagName(rawTag)
    pos = gt + 1
    if (!name) {
      continue
    }
    if (skipDepth > 0) {
      if (name === skipTag) {
        skipDepth += closing ? -1 : selfClosing ? 0 : 1
        if (skipDepth <= 0) {
          skipDepth = 0
          skipTag = ''
        }
      }
      continue
    }
    if (!closing && !selfClosing && SKIP_BODY_TAGS.has(name)) {
      skipDepth = 1
      skipTag = name
      continue
    }
    if (options.skipBoilerplate && BOILERPLATE_TAGS.has(name) && !selfClosing) {
      boilerplateDepth = Math.max(0, boilerplateDepth + (closing ? -1 : 1))
      continue
    }
    if (options.scopeTag && name === options.scopeTag && !selfClosing) {
      scopeDepth = Math.max(0, scopeDepth + (closing ? -1 : 1))
      if (closing && scopeDepth === 0) {
        chunks.push('\n\n')
      }
      continue
    }
    if (!isActive()) {
      continue
    }
    if (name === 'pre' && !selfClosing) {
      if (!closing) {
        preDepth += 1
      } else if (preDepth > 0) {
        preDepth -= 1
        if (preDepth === 0) {
          const code = preBuf.trim()
          if (code) {
            chunks.push(`\n\n\`\`\`\n${code.slice(0, 4_000)}\n\`\`\`\n\n`)
          }
          preBuf = ''
        }
      }
      continue
    }
    if (preDepth > 0) {
      continue
    }
    if (name === 'a' && !selfClosing) {
      if (!closing) {
        linkHref = safeAbsoluteHttpUrl(parseHtmlTagAttrs(rawTag).get('href') ?? '', baseUrl) ?? ''
        linkBuf = ''
      } else if (linkHref !== null) {
        const label = linkBuf.replace(/\s+/g, ' ').trim().slice(0, 160)
        if (label && linkHref && linkHref !== label) {
          chunks.push(`[${label}](${linkHref})`)
        } else if (label || linkHref) {
          chunks.push(label || linkHref)
        }
        linkHref = null
        linkBuf = ''
      }
      continue
    }
    if (linkHref !== null) {
      if (name === 'br') {
        linkBuf += ' '
      }
      continue
    }
    if (/^h[1-6]$/.test(name)) {
      chunks.push(closing ? '\n\n' : `\n\n${'#'.repeat(Number(name[1]))} `)
    } else if (name === 'li') {
      chunks.push(closing ? '\n' : '\n- ')
    } else if (name === 'blockquote') {
      chunks.push(closing ? '\n\n' : '\n\n> ')
    } else if (name === 'br' || name === 'hr') {
      chunks.push('\n')
    } else if (name === 'td' || name === 'th') {
      if (!closing) {
        chunks.push(' | ')
      }
    } else if (BLOCK_BREAK_TAGS.has(name) && closing) {
      chunks.push('\n\n')
    }
  }
  return compactMarkdownLines(chunks.join(''))
}

/** Extracts title, meta description, and clean bounded Markdown text from HTML, JSON, or plain text in O(N). */
export function extractReadableWebContent(
  bodyText: string,
  contentType: string,
  baseUrl: string,
  maxChars = 12_000
): ExtractedWebPage {
  const limit = Math.max(500, Math.min(24_000, Math.floor(maxChars)))
  const mime = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? ''
  const isHtml =
    mime === 'text/html' ||
    mime === 'application/xhtml+xml' ||
    (!mime && /<(?:!doctype\s+html|html|body|head|article|main)\b/i.test(bodyText.slice(0, 1024)))

  let title = ''
  let description = ''
  let fullText = ''

  if (mime === 'application/json' || mime.endsWith('+json')) {
    try {
      fullText = JSON.stringify(JSON.parse(bodyText), null, 2)
    } catch {
      fullText = bodyText.trim()
    }
  } else if (isHtml) {
    const meta = extractHtmlHeadMeta(bodyText)
    title = meta.title
    description = meta.description
    const mainText = renderHtmlLinear(bodyText, baseUrl, { skipBoilerplate: true, scopeTag: 'main' })
    const articleText =
      mainText.length >= 160
        ? ''
        : renderHtmlLinear(bodyText, baseUrl, { skipBoilerplate: true, scopeTag: 'article' })
    if (mainText.length >= 160) {
      fullText = mainText
    } else if (articleText.length >= 160) {
      fullText = articleText
    } else {
      const cleaned = renderHtmlLinear(bodyText, baseUrl, { skipBoilerplate: true })
      fullText = cleaned.length >= 120 ? cleaned : renderHtmlLinear(bodyText, baseUrl, { skipBoilerplate: false })
    }
  } else {
    fullText = bodyText.replace(BIDI_INVISIBLE_RE, '').replace(/\r\n/g, '\n').trim()
  }

  const originalCharLength = fullText.length
  const truncated = originalCharLength > limit
  const text = truncated ? `${fullText.slice(0, limit).trimEnd()}\n\n[truncated]` : fullText
  return { title, description, text, truncated, originalCharLength }
}
