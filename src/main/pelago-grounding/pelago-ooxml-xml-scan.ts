// Strictly linear O(N) XML element & attribute scanner for hardened OOXML extraction (zero ReDoS).

export type ScannedXmlElement = {
  localName: string
  attrs: string
  /** `null` for self-closing tags (`<w:p/>`, `<si/>`); string body for paired tags. */
  inner: string | null
}

/** Decodes standard XML 1.0 character and predefined entities without custom DTD expansion. */
export function decodeXmlEntities(raw: string): string {
  if (!raw.includes('&')) {
    return raw
  }
  return raw.replace(
    /&(?:#x([0-9a-fA-F]{1,6})|#([0-9]{1,7})|(amp|lt|gt|quot|apos));/g,
    (m, hx, dc, nm) => {
      if (nm === 'amp') {
        return '&'
      }
      if (nm === 'lt') {
        return '<'
      }
      if (nm === 'gt') {
        return '>'
      }
      if (nm === 'quot') {
        return '"'
      }
      if (nm === 'apos') {
        return "'"
      }
      const cp = hx ? Number.parseInt(hx, 16) : Number.parseInt(dc, 10)
      if (!Number.isFinite(cp) || cp <= 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        return m
      }
      return String.fromCodePoint(cp)
    }
  )
}

function isNameChar(c: number): boolean {
  return (
    (c >= 65 && c <= 90) ||
    (c >= 97 && c <= 122) ||
    (c >= 48 && c <= 57) ||
    c === 95 ||
    c === 45 ||
    c === 58 ||
    c === 46
  )
}

function isSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13
}

/** Finds closing `>` of an XML start tag starting at `from`, respecting single/double quotes. */
function findTagEnd(xml: string, from: number): number {
  let quote = 0
  for (let i = from; i < xml.length; i += 1) {
    const c = xml.charCodeAt(i)
    if (quote !== 0) {
      if (c === quote) {
        quote = 0
      }
    } else if (c === 34 || c === 39) {
      quote = c
    } else if (c === 62) {
      return i
    }
  }
  return -1
}

function splitLocalName(qname: string): string {
  const colon = qname.lastIndexOf(':')
  return colon === -1 ? qname : qname.slice(colon + 1)
}

/** Advances past comments (`<!--`), CDATA (`<![CDATA[`), declarations (`<!`), or PIs (`<?`); returns -1 on EOF. */
function skipNonTagMarkup(xml: string, lt: number): number {
  const next = xml.charCodeAt(lt + 1)
  if (next === 33) {
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      return end === -1 ? -1 : end + 3
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      return end === -1 ? -1 : end + 3
    }
    const end = xml.indexOf('>', lt + 2)
    return end === -1 ? -1 : end + 1
  }
  if (next === 63) {
    const end = xml.indexOf('?>', lt + 2)
    return end === -1 ? -1 : end + 2
  }
  return -2
}

function scanNameEnd(xml: string, start: number): number {
  let end = start
  while (end < xml.length && isNameChar(xml.charCodeAt(end))) {
    end += 1
  }
  return end
}

/** Finds matching closing tag `{ closeStart, closeEnd }` for `localName` starting at `from`, tracking nested depth. */
function findMatchingCloseTag(
  xml: string,
  localName: string,
  from: number
): { closeStart: number; closeEnd: number } | null {
  const len = xml.length
  let depth = 1
  let scan = from
  while (scan < len && depth > 0) {
    const nlt = xml.indexOf('<', scan)
    if (nlt === -1 || nlt + 1 >= len) {
      break
    }
    const nSkip = skipNonTagMarkup(xml, nlt)
    if (nSkip === -1) {
      break
    }
    if (nSkip >= 0) {
      scan = nSkip
      continue
    }
    if (xml.charCodeAt(nlt + 1) === 47) {
      const ce = scanNameEnd(xml, nlt + 2)
      const gt = xml.indexOf('>', ce)
      if (gt === -1) {
        break
      }
      if (splitLocalName(xml.slice(nlt + 2, ce)) === localName) {
        depth -= 1
        if (depth === 0) {
          return { closeStart: nlt, closeEnd: gt }
        }
      }
      scan = gt + 1
      continue
    }
    const oe = scanNameEnd(xml, nlt + 1)
    const gt = findTagEnd(xml, oe)
    if (gt === -1) {
      break
    }
    if (
      !(gt > oe && xml.charCodeAt(gt - 1) === 47) &&
      splitLocalName(xml.slice(nlt + 1, oe)) === localName
    ) {
      depth += 1
    }
    scan = gt + 1
  }
  return null
}

/**
 * Single-pass linear O(N) XML scanner for top-level occurrences of `targetLocalNames`.
 * Handles self-closing tags, arbitrary namespace prefixes, nested same-name tags, comments, and CDATA.
 * Malformed unclosed target tags terminate scanning immediately (strict O(N) bound).
 */
export function scanXmlElements(
  xml: string,
  targetLocalNames: ReadonlySet<string>,
  onElement: (el: ScannedXmlElement) => boolean | void,
  maxElements = 200_000
): void {
  let pos = 0
  let count = 0
  const len = xml.length
  while (pos < len && count < maxElements) {
    const lt = xml.indexOf('<', pos)
    if (lt === -1 || lt + 1 >= len) {
      break
    }
    const skipped = skipNonTagMarkup(xml, lt)
    if (skipped === -1) {
      break
    }
    if (skipped >= 0) {
      pos = skipped
      continue
    }
    if (xml.charCodeAt(lt + 1) === 47) {
      const end = xml.indexOf('>', lt + 2)
      if (end === -1) {
        break
      }
      pos = end + 1
      continue
    }
    const nameEnd = scanNameEnd(xml, lt + 1)
    if (nameEnd === lt + 1) {
      pos = lt + 1
      continue
    }
    const localName = splitLocalName(xml.slice(lt + 1, nameEnd))
    const tagEnd = findTagEnd(xml, nameEnd)
    if (tagEnd === -1) {
      break
    }
    const selfClosing = tagEnd > nameEnd && xml.charCodeAt(tagEnd - 1) === 47
    if (!targetLocalNames.has(localName)) {
      pos = tagEnd + 1
      continue
    }
    const attrs = xml.slice(nameEnd, selfClosing ? tagEnd - 1 : tagEnd)
    if (selfClosing) {
      count += 1
      if (onElement({ localName, attrs, inner: null }) === false) {
        return
      }
      pos = tagEnd + 1
      continue
    }
    const matched = findMatchingCloseTag(xml, localName, tagEnd + 1)
    if (!matched) {
      return
    }
    count += 1
    if (onElement({ localName, attrs, inner: xml.slice(tagEnd + 1, matched.closeStart) }) === false) {
      return
    }
    pos = matched.closeEnd + 1
  }
}

/** Zero-RegExp linear XML attribute extractor (handles exact attribute names and quoted entities). */
export function extractXmlAttr(tagAttrs: string, attrName: string): string | null {
  let i = 0
  const len = tagAttrs.length
  while (i < len) {
    while (i < len && isSpace(tagAttrs.charCodeAt(i))) {
      i += 1
    }
    const nameStart = i
    i = scanNameEnd(tagAttrs, i)
    if (i === nameStart) {
      i += 1
      continue
    }
    const name = tagAttrs.slice(nameStart, i)
    while (i < len && isSpace(tagAttrs.charCodeAt(i))) {
      i += 1
    }
    if (i >= len || tagAttrs.charCodeAt(i) !== 61) {
      continue
    }
    i += 1
    while (i < len && isSpace(tagAttrs.charCodeAt(i))) {
      i += 1
    }
    const q = i < len ? tagAttrs.charCodeAt(i) : 0
    if (q !== 34 && q !== 39) {
      continue
    }
    const valEnd = tagAttrs.indexOf(q === 34 ? '"' : "'", i + 1)
    if (valEnd === -1) {
      break
    }
    if (name === attrName) {
      return decodeXmlEntities(tagAttrs.slice(i + 1, valEnd))
    }
    i = valEnd + 1
  }
  return null
}

/** Strips elements with given local names (e.g. XLSX `<rPh>` phonetic guides) in linear time with O(matches) allocations. */
export function stripXmlElements(xml: string, stripLocalNames: ReadonlySet<string>): string {
  if (!xml.includes('<') || ![...stripLocalNames].some((name) => xml.includes(name))) {
    return xml
  }
  const chunks: string[] = []
  let copyStart = 0
  let pos = 0
  while (pos < xml.length) {
    const lt = xml.indexOf('<', pos)
    if (lt === -1) {
      break
    }
    if (xml.startsWith('<!--', lt)) {
      const endComment = xml.indexOf('-->', lt + 4)
      pos = endComment === -1 ? xml.length : endComment + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const endCdata = xml.indexOf(']]>', lt + 9)
      pos = endCdata === -1 ? xml.length : endCdata + 3
      continue
    }
    const nameEnd = scanNameEnd(xml, lt + 1)
    const localName = nameEnd > lt + 1 ? splitLocalName(xml.slice(lt + 1, nameEnd)) : ''
    if (!stripLocalNames.has(localName)) { pos = lt + 1; continue }
    const gt = findTagEnd(xml, nameEnd)
    if (gt === -1) { break }
    if (lt > copyStart) { chunks.push(xml.slice(copyStart, lt)) }
    if (gt > nameEnd && xml.charCodeAt(gt - 1) === 47) {
      pos = gt + 1
    } else {
      const matched = findMatchingCloseTag(xml, localName, gt + 1)
      pos = matched ? matched.closeEnd + 1 : xml.length
    }
    copyStart = pos
  }
  if (chunks.length === 0 && copyStart === 0) { return xml }
  if (copyStart < xml.length) { chunks.push(xml.slice(copyStart)) }
  return chunks.join('')
}
