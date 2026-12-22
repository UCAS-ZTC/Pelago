// Linear O(N) HTML tag/attribute/element scanning utilities shared by web_fetch & web_search parsers.
import { decodeHtmlEntities } from '../../shared/text/html-entities'

export const BIDI_INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g

export function cleanSingleLineHtml(raw: string, maxLen: number): string {
  return decodeHtmlEntities(raw).replace(BIDI_INVISIBLE_RE, '').replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

export function stripTagsLinear(raw: string): string {
  const parts: string[] = []
  let pos = 0
  while (pos < raw.length) {
    const lt = raw.indexOf('<', pos)
    if (lt === -1) {
      parts.push(raw.slice(pos))
      break
    }
    if (lt > pos) {
      parts.push(raw.slice(pos, lt))
    }
    const gt = raw.indexOf('>', lt + 1)
    if (gt === -1) {
      break
    }
    parts.push(' ')
    pos = gt + 1
  }
  return parts.join('')
}

export function cleanHtmlSnippetText(raw: string, maxLen: number): string {
  return cleanSingleLineHtml(stripTagsLinear(raw), maxLen)
}

export function hasCssClass(classValue: string | undefined, target: string): boolean {
  return Boolean(classValue && classValue.split(/\s+/).some((cls) => cls === target))
}

/** Linear O(N) attribute parser for a single HTML start-tag body (supports both " and ' quotes and apostrophes). */
export function parseHtmlTagAttrs(tagInner: string): Map<string, string> {
  const attrs = new Map<string, string>()
  let i = 0
  const len = tagInner.length
  while (i < len && !/\s/.test(tagInner[i]!)) {
    i += 1
  }
  while (i < len) {
    while (i < len && (/\s/.test(tagInner[i]!) || tagInner[i] === '/')) {
      i += 1
    }
    const nameStart = i
    while (i < len && !/[\s=/>]/.test(tagInner[i]!)) {
      i += 1
    }
    const name = tagInner.slice(nameStart, i).toLowerCase()
    if (!name) {
      i += 1
      continue
    }
    while (i < len && /\s/.test(tagInner[i]!)) {
      i += 1
    }
    if (i >= len || tagInner[i] !== '=') {
      attrs.set(name, '')
      continue
    }
    i += 1
    while (i < len && /\s/.test(tagInner[i]!)) {
      i += 1
    }
    const quote = tagInner[i]
    let val = ''
    if (quote === '"' || quote === "'") {
      i += 1
      const valStart = i
      const endQ = tagInner.indexOf(quote, i)
      if (endQ === -1) {
        val = tagInner.slice(valStart)
        i = len
      } else {
        val = tagInner.slice(valStart, endQ)
        i = endQ + 1
      }
    } else {
      const valStart = i
      while (i < len && !/[\s>]/.test(tagInner[i]!)) {
        i += 1
      }
      val = tagInner.slice(valStart, i)
    }
    if (!attrs.has(name)) {
      attrs.set(name, val)
    }
  }
  return attrs
}

export function readHtmlTagName(tagBody: string): { closing: boolean; name: string; selfClosing: boolean } {
  let trimmed = tagBody.trim()
  const selfClosing = trimmed.endsWith('/')
  if (selfClosing) {
    trimmed = trimmed.slice(0, -1).trim()
  }
  const closing = trimmed.startsWith('/')
  const start = closing ? 1 : 0
  let end = start
  while (end < trimmed.length && /[A-Za-z0-9:-]/.test(trimmed[end]!)) {
    end += 1
  }
  return { closing, name: trimmed.slice(start, end).toLowerCase(), selfClosing }
}

/** Linear O(N) tag scanner finding the first `tagName` matching `predicate` and returning inner HTML. */
export function findFirstElementInner(
  html: string,
  tagName: string,
  predicate: (attrs: Map<string, string>) => boolean,
  startFrom = 0
): { inner: string; attrs: Map<string, string>; endPos: number } | null {
  const lower = html.toLowerCase()
  const needle = `<${tagName}`
  const closeNeedle = `</${tagName}`
  let pos = startFrom
  while (pos < html.length) {
    const lt = lower.indexOf(needle, pos)
    if (lt === -1) {
      return null
    }
    const afterChar = lower[lt + needle.length]
    if (afterChar && !/[\s/>]/.test(afterChar)) {
      pos = lt + needle.length
      continue
    }
    const gt = html.indexOf('>', lt + needle.length)
    if (gt === -1) {
      return null
    }
    const attrs = parseHtmlTagAttrs(html.slice(lt + 1, gt))
    if (!predicate(attrs)) {
      pos = gt + 1
      continue
    }
    const closeIdx = lower.indexOf(closeNeedle, gt + 1)
    if (closeIdx === -1) {
      return null
    }
    const closeGt = html.indexOf('>', closeIdx + closeNeedle.length)
    return {
      inner: html.slice(gt + 1, closeIdx),
      attrs,
      endPos: closeGt === -1 ? html.length : closeGt + 1
    }
  }
  return null
}

/** Linear O(N) head metadata scanner (bounded to first 64 KiB). */
export function extractHtmlHeadMeta(html: string): { title: string; description: string } {
  const headSlice = html.slice(0, 65_536)
  let title = ''
  let description = ''
  let pos = 0
  while (pos < headSlice.length) {
    const lt = headSlice.indexOf('<', pos)
    if (lt === -1) {
      break
    }
    if (headSlice.startsWith('<!--', lt)) {
      const endComment = headSlice.indexOf('-->', lt + 4)
      pos = endComment === -1 ? headSlice.length : endComment + 3
      continue
    }
    const gt = headSlice.indexOf('>', lt + 1)
    if (gt === -1) {
      break
    }
    const rawTag = headSlice.slice(lt + 1, gt)
    const { closing, name } = readHtmlTagName(rawTag)
    pos = gt + 1
    if (closing && name === 'head') {
      break
    }
    if (!closing && name === 'title' && !title) {
      const closeIdx = headSlice.slice(pos, pos + 1024).toLowerCase().indexOf('</title')
      if (closeIdx !== -1) {
        title = cleanSingleLineHtml(headSlice.slice(pos, pos + closeIdx), 200)
        pos += closeIdx + 7
      }
    } else if (!closing && name === 'meta' && !description) {
      const attrs = parseHtmlTagAttrs(rawTag)
      const key = (attrs.get('name') ?? attrs.get('property') ?? '').toLowerCase()
      const content = attrs.get('content') ?? ''
      if ((key === 'description' || key === 'og:description') && content.trim()) {
        description = cleanSingleLineHtml(content, 320)
      }
    }
  }
  return { title, description }
}
