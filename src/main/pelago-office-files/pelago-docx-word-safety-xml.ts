// Fail-closed single-pass XML active-content & nested/cross-paragraph field inspector for .docx parts.
import { decodeXmlEntities } from '../pelago-grounding/pelago-ooxml-xml-scan'
import type { DocxWordSafetyResult } from './pelago-docx-word-safety'

const MAX_SAFETY_XML_TAGS = 200_000
const SAFE_EXTERNAL_HYPERLINK_SCHEME_RE = /^(?:https?:\/\/|mailto:|#)/i
const DANGEROUS_FIELD_INSTR_RE =
  /^\s*(?:dde|ddeauto|includetext|includepicture|include|link|import|rd|database|embed)(?:\s|$|"|\\)/i
const HYPERLINK_FIELD_RE = /^\s*hyperlink(?:\s|$|"|\\)/i

export function extractAttrCaseInsensitive(attrs: string, targetName: string): string | null {
  const want = targetName.toLowerCase()
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = re.exec(attrs)) !== null) {
    const rawName = match[1]!
    const local = rawName.includes(':') ? rawName.slice(rawName.lastIndexOf(':') + 1) : rawName
    if (rawName.toLowerCase() === want || local.toLowerCase() === want) {
      return decodeXmlEntities(match[2] ?? match[3] ?? '')
    }
  }
  return null
}

function isSafeHyperlinkFieldInstruction(instr: string): boolean {
  const rest = instr.replace(/^\s*hyperlink\s*/i, '').trim()
  if (!rest) {
    return false
  }
  // Parse Word HYPERLINK field tokens (`"url"` or bare token, skipping `\x` switches; `\l` marks internal bookmark).
  let i = 0
  let sawBookmarkSwitch = false
  let target: string | null = null
  while (i < rest.length) {
    while (i < rest.length && /\s/.test(rest[i]!)) { i += 1 }
    if (i >= rest.length) { break }
    if (rest[i] === '\\' && /[a-z]/i.test(rest[i + 1] ?? '') && (i + 2 >= rest.length || /\s/.test(rest[i + 2]!))) {
      const sw = rest[i + 1]!.toLowerCase()
      i += 2
      if (sw === 'l') { sawBookmarkSwitch = true }
      // Switches `\l`, `\o`, `\t` take a following argument token.
      if (sw === 'l' || sw === 'o' || sw === 't') {
        while (i < rest.length && /\s/.test(rest[i]!)) { i += 1 }
        if (rest[i] === '"') {
          const end = rest.indexOf('"', i + 1)
          i = end === -1 ? rest.length : end + 1
        } else {
          while (i < rest.length && !/\s/.test(rest[i]!)) { i += 1 }
        }
      }
      continue
    }
    if (rest[i] === '"') {
      const end = rest.indexOf('"', i + 1)
      if (end === -1) { return false }
      target = rest.slice(i + 1, end).trim()
      break
    }
    const start = i
    while (i < rest.length && !/\s/.test(rest[i]!)) { i += 1 }
    target = rest.slice(start, i).trim()
    break
  }
  if (target === null) {
    return sawBookmarkSwitch
  }
  return SAFE_EXTERNAL_HYPERLINK_SCHEME_RE.test(target)
}

function checkFieldInstruction(instr: string): DocxWordSafetyResult {
  if (DANGEROUS_FIELD_INSTR_RE.test(instr)) {
    return {
      safe: false,
      category: 'external_rel',
      reason: 'it contains an external or dynamic field code (DDE/INCLUDE/LINK/DATABASE/EMBED)'
    }
  }
  if (HYPERLINK_FIELD_RE.test(instr) && !isSafeHyperlinkFieldInstruction(instr)) {
    return {
      safe: false,
      category: 'external_rel',
      reason: 'it contains a non-web HYPERLINK field target'
    }
  }
  return { safe: true }
}

function findTagCloseGt(xml: string, from: number): number {
  let quote = 0
  for (let i = from; i < xml.length; i += 1) {
    const c = xml.charCodeAt(i)
    if (quote !== 0) {
      if (c === quote) { quote = 0 }
    } else if (c === 34 || c === 39) {
      quote = c
    } else if (c === 62) {
      return i
    }
  }
  return -1
}

function localNameOf(qname: string): string {
  const colon = qname.lastIndexOf(':')
  return colon === -1 ? qname : qname.slice(colon + 1)
}

/** Fail-closed single-pass inspector across all tags in any `.xml` part (handles nested & cross-paragraph fields). */
export function inspectXmlPartForActiveContent(xml: string): DocxWordSafetyResult {
  const fieldStack: { instr: string; separated: boolean }[] = []
  let pos = 0
  let tagCount = 0
  const len = xml.length

  while (pos < len) {
    const lt = xml.indexOf('<', pos)
    if (lt === -1) { break }
    if (lt + 1 >= len) {
      return { safe: false, category: 'invalid', reason: 'malformed XML tag encountered during safety scan' }
    }
    const next = xml.charCodeAt(lt + 1)
    if (next === 33) {
      if (xml.startsWith('<!--', lt)) {
        const end = xml.indexOf('-->', lt + 4)
        if (end === -1) { return { safe: false, category: 'invalid', reason: 'unterminated XML comment' } }
        pos = end + 3
        continue
      }
      if (xml.startsWith('<![CDATA[', lt)) {
        const end = xml.indexOf(']]>', lt + 9)
        if (end === -1) { return { safe: false, category: 'invalid', reason: 'unterminated CDATA section' } }
        pos = end + 3
        continue
      }
      const end = xml.indexOf('>', lt + 2)
      if (end === -1) { return { safe: false, category: 'invalid', reason: 'unterminated XML declaration' } }
      pos = end + 1
      continue
    }
    if (next === 63) {
      const end = xml.indexOf('?>', lt + 2)
      if (end === -1) { return { safe: false, category: 'invalid', reason: 'unterminated XML processing instruction' } }
      pos = end + 2
      continue
    }
    if (next === 47) {
      const end = xml.indexOf('>', lt + 2)
      if (end === -1) { return { safe: false, category: 'invalid', reason: 'unterminated XML close tag' } }
      pos = end + 1
      continue
    }

    tagCount += 1
    if (tagCount > MAX_SAFETY_XML_TAGS) {
      return {
        safe: false,
        category: 'invalid',
        reason: `XML part exceeds safe element inspection limit (${MAX_SAFETY_XML_TAGS})`
      }
    }

    let nameEnd = lt + 1
    while (nameEnd < len && /[A-Za-z0-9_.:-]/.test(xml[nameEnd]!)) { nameEnd += 1 }
    if (nameEnd === lt + 1) {
      return { safe: false, category: 'invalid', reason: 'invalid XML element name' }
    }
    const gt = findTagCloseGt(xml, nameEnd)
    if (gt === -1) {
      return { safe: false, category: 'invalid', reason: 'unterminated XML start tag' }
    }
    const selfClosing = gt > nameEnd && xml.charCodeAt(gt - 1) === 47
    const local = localNameOf(xml.slice(lt + 1, nameEnd))
    const localLow = local.toLowerCase()
    const attrs = xml.slice(nameEnd, selfClosing ? gt - 1 : gt)

    if (local === 'altChunk') {
      return { safe: false, category: 'embedded_active', reason: 'it contains an altChunk content block' }
    }
    if (local === 'OLEObject' || localLow === 'object') {
      return { safe: false, category: 'embedded_active', reason: 'it contains an embedded OLE object' }
    }
    if (local === 'control') {
      return { safe: false, category: 'embedded_active', reason: 'it contains an ActiveX control' }
    }
    if (localLow === 'webextension' || localLow === 'taskpanes') {
      return { safe: false, category: 'embedded_active', reason: 'it contains an Office Web Add-in (webextension)' }
    }
    if (local === 'attachedTemplate') {
      return { safe: false, category: 'external_rel', reason: 'it references an attached template' }
    }
    if (local === 'mailMerge') {
      return { safe: false, category: 'external_rel', reason: 'it contains a mail-merge external data source' }
    }
    if (local === 'subDoc') {
      return { safe: false, category: 'external_rel', reason: 'it contains an external sub-document reference' }
    }
    if (local === 'fldSimple') {
      const check = checkFieldInstruction(extractAttrCaseInsensitive(attrs, 'instr') ?? '')
      if (!check.safe) { return check }
    } else if (local === 'fldChar') {
      const kind = (extractAttrCaseInsensitive(attrs, 'fldCharType') ?? '').toLowerCase()
      if (kind === 'begin') {
        fieldStack.push({ instr: '', separated: false })
      } else if (kind === 'separate') {
        const top = fieldStack.at(-1)
        if (top) {
          if (top.instr) {
            const check = checkFieldInstruction(top.instr)
            if (!check.safe) { return check }
          }
          top.separated = true
        }
      } else if (kind === 'end') {
        const top = fieldStack.pop()
        if (top?.instr) {
          const check = checkFieldInstruction(top.instr)
          if (!check.safe) { return check }
        }
      }
    } else if (local === 'instrText' && !selfClosing) {
      const closeRe = /<\/(?:[A-Za-z_][\w.-]*:)?instrText\s*>/gi
      closeRe.lastIndex = gt + 1
      const closeMatch = closeRe.exec(xml)
      if (!closeMatch) {
        return { safe: false, category: 'invalid', reason: 'unterminated instrText element' }
      }
      const rawChunk = xml
        .slice(gt + 1, closeMatch.index)
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      const chunk = decodeXmlEntities(rawChunk)
      const top = fieldStack.at(-1)
      if (top && !top.separated) {
        top.instr += chunk
      } else if (chunk.trim()) {
        const check = checkFieldInstruction(chunk)
        if (!check.safe) { return check }
      }
      pos = closeRe.lastIndex
      continue
    }
    pos = gt + 1
  }

  for (const unclosed of fieldStack) {
    if (unclosed.instr) {
      const check = checkFieldInstruction(unclosed.instr)
      if (!check.safe) { return check }
    }
  }
  return { safe: true }
}
