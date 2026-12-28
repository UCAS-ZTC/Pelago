// Turns a GitHub release body into the short text of the update card.
// Output is plain text: the introduction on the first line, then one "• item" per line.

const MAX_ITEMS = 6
const MAX_LINE_INPUT = 1_024
const MIN_TEXT = 4
const ITEM_MARKER_RE = /^(?:[-*+]|\d{1,3}[.)])\s+/
const SENTENCE_END_RE = /[\u3002\uFF01\uFF1F]|[.!?](?=\s|$)/g
const CJK_EDGE_RE = /[\u3000-\u30FF\u4E00-\u9FFF\uFF00-\uFFEF]$/

function toPlainText(markdown: string): string {
  // Non-overlapping character classes keep hostile input linear.
  return markdown
    .replace(/!\[[^[\]]*\]\([^()]*\)/g, '')
    .replace(/\[([^[\]]+)\]\([^()]*\)/g, '$1')
    .replace(/<[^<>]{1,120}>/g, ' ')
    .replace(/[*_`~]/g, '')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Whole sentences up to `maxLen`; null when not even the first one fits. */
function wholeSentences(text: string, maxLen: number): string | null {
  if (text.length <= maxLen) {
    return text
  }
  let end = 0
  for (const match of text.slice(0, maxLen).matchAll(SENTENCE_END_RE)) {
    end = match.index + match[0].length
  }
  return end > 0 ? text.slice(0, end) : null
}

/** "**Topic**: details" is one line on the card: the topic. The release page has the details. */
function itemText(markdown: string): string {
  const topic = /^\*\*([^*]{2,80})\*\*\s*[:\uFF1A]/.exec(markdown)?.[1]
  const topicWithColon = /^\*\*([^*]{2,80})[:\uFF1A]\s*\*\*/.exec(markdown)?.[1]
  return toPlainText(topic ?? topicWithColon ?? markdown)
}

function joinParagraph(previous: string, next: string): string {
  return previous && !CJK_EDGE_RE.test(previous) ? `${previous} ${next}` : `${previous}${next}`
}

function readBody(markdown: string): { intro: string; items: string[] } {
  let intro = ''
  const items: string[] = []
  let inFence = false
  for (const rawLine of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine
      .slice(0, MAX_LINE_INPUT)
      .replace(/^\s*>\s?/, '')
      .trimEnd()
    const text = line.trim()
    if (text.startsWith('```')) {
      inFence = !inFence
      continue
    }
    if (inFence || !text || /^(?:#|\||<!--|!\[|\[!)/.test(text)) {
      continue
    }
    if (/^[-*_]{3,}$/.test(text)) {
      // Below the rule are build details (commit, installer name) or a second language.
      if (intro || items.length > 0) {
        break
      }
      continue
    }
    if (ITEM_MARKER_RE.test(text)) {
      const nested = /^\s{2,}/.test(line) && items.length > 0
      const item = nested ? '' : itemText(text.replace(ITEM_MARKER_RE, ''))
      if (item.length >= MIN_TEXT) {
        items.push(item)
      }
    } else if (items.length === 0) {
      const plain = toPlainText(text)
      intro = plain ? joinParagraph(intro, plain) : intro
    }
    if (items.length >= MAX_ITEMS) {
      break
    }
  }
  return { intro, items }
}

/** Never ends inside a sentence or an item; only one endless first sentence is cut with "…". */
export function summarizeReleaseBody(markdown: string, maxLen = 340): string {
  const { intro, items } = readBody(markdown)
  const lines: string[] = []
  let left = maxLen
  const introText = intro && wholeSentences(intro, items.length > 0 ? maxLen / 2 : maxLen)
  if (introText && introText.length >= MIN_TEXT) {
    lines.push(introText)
    left -= introText.length
  }
  for (const item of items) {
    const text = wholeSentences(item, Math.min(left, maxLen / 2))
    if (!text) {
      break
    }
    lines.push(`\u2022 ${text}`)
    left -= text.length
  }
  if (lines.length > 0) {
    return lines.join('\n')
  }
  const endless = intro || items[0] || ''
  return endless.length > maxLen ? `${endless.slice(0, maxLen - 1).trimEnd()}\u2026` : endless
}
