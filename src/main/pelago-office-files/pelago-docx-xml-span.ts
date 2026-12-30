// Linear O(N) XML span scanner and non-overlapping span splicer for safe OOXML editing.

export type XmlSpan = {
  tagName: string
  localName: string
  attrs: string
  start: number
  openEnd: number
  closeStart: number
  end: number
  selfClosing: boolean
}

export type XmlTextEdit = {
  start: number
  end: number
  replacement: string
}

export function isXmlNameChar(c: number): boolean {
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

export function isXmlSpace(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13
}

function splitLocalName(qname: string): string {
  const colon = qname.lastIndexOf(':')
  return colon === -1 ? qname : qname.slice(colon + 1)
}

export function scanXmlNameEnd(xml: string, start: number, limit: number): number {
  let end = start
  while (end < limit && isXmlNameChar(xml.charCodeAt(end))) {
    end += 1
  }
  return end
}

function findTagEnd(xml: string, from: number, limit: number): number {
  let quote = 0
  for (let i = from; i < limit; i += 1) {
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

function skipNonTagMarkup(xml: string, lt: number, limit: number): number {
  const next = xml.charCodeAt(lt + 1)
  if (next === 33) {
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4)
      return end === -1 || end + 3 > limit ? -1 : end + 3
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9)
      return end === -1 || end + 3 > limit ? -1 : end + 3
    }
    const end = xml.indexOf('>', lt + 2)
    return end === -1 || end + 1 > limit ? -1 : end + 1
  }
  if (next === 63) {
    const end = xml.indexOf('?>', lt + 2)
    return end === -1 || end + 2 > limit ? -1 : end + 2
  }
  return -2
}

function findMatchingClose(
  xml: string,
  localName: string,
  from: number,
  limit: number
): { closeStart: number; closeEnd: number } | null {
  let depth = 1
  let scan = from
  while (scan < limit && depth > 0) {
    const nlt = xml.indexOf('<', scan)
    if (nlt === -1 || nlt + 1 >= limit) {
      break
    }
    const skipped = skipNonTagMarkup(xml, nlt, limit)
    if (skipped === -1) {
      break
    }
    if (skipped >= 0) {
      scan = skipped
      continue
    }
    if (xml.charCodeAt(nlt + 1) === 47) {
      const ce = scanXmlNameEnd(xml, nlt + 2, limit)
      const gt = xml.indexOf('>', ce)
      if (gt === -1 || gt >= limit) {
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
    const oe = scanXmlNameEnd(xml, nlt + 1, limit)
    const gt = findTagEnd(xml, oe, limit)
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

function scanSpansInternal(
  xml: string,
  rangeStart: number,
  rangeEnd: number,
  directOnly: boolean,
  targetLocalNames?: ReadonlySet<string>,
  skipLocalNames?: ReadonlySet<string>
): XmlSpan[] {
  const out: XmlSpan[] = []
  let pos = rangeStart
  while (pos < rangeEnd) {
    const lt = xml.indexOf('<', pos)
    if (lt === -1 || lt + 1 >= rangeEnd) {
      break
    }
    const skipped = skipNonTagMarkup(xml, lt, rangeEnd)
    if (skipped === -1) {
      break
    }
    if (skipped >= 0) {
      pos = skipped
      continue
    }
    if (xml.charCodeAt(lt + 1) === 47) {
      const gt = xml.indexOf('>', lt + 2)
      if (gt === -1 || gt >= rangeEnd) {
        break
      }
      pos = gt + 1
      continue
    }
    const nameEnd = scanXmlNameEnd(xml, lt + 1, rangeEnd)
    if (nameEnd === lt + 1) {
      pos = lt + 1
      continue
    }
    const tagName = xml.slice(lt + 1, nameEnd)
    const localName = splitLocalName(tagName)
    const gt = findTagEnd(xml, nameEnd, rangeEnd)
    if (gt === -1) {
      break
    }
    const selfClosing = gt > nameEnd && xml.charCodeAt(gt - 1) === 47
    if (!directOnly && skipLocalNames?.has(localName)) {
      if (selfClosing) {
        pos = gt + 1
      } else {
        const closed = findMatchingClose(xml, localName, gt + 1, rangeEnd)
        pos = closed ? closed.closeEnd + 1 : rangeEnd
      }
      continue
    }
    if (!directOnly && targetLocalNames && !targetLocalNames.has(localName)) {
      pos = gt + 1
      continue
    }
    const attrs = xml.slice(nameEnd, selfClosing ? gt - 1 : gt)
    if (selfClosing) {
      out.push({
        tagName,
        localName,
        attrs,
        start: lt,
        openEnd: gt + 1,
        closeStart: gt + 1,
        end: gt + 1,
        selfClosing: true
      })
      pos = gt + 1
      continue
    }
    const closed = findMatchingClose(xml, localName, gt + 1, rangeEnd)
    if (!closed) {
      break
    }
    out.push({
      tagName,
      localName,
      attrs,
      start: lt,
      openEnd: gt + 1,
      closeStart: closed.closeStart,
      end: closed.closeEnd + 1,
      selfClosing: false
    })
    pos = closed.closeEnd + 1
  }
  return out
}

/** Returns direct child element spans inside `[rangeStart, rangeEnd)` in strict linear time. */
export function findDirectChildSpans(
  xml: string,
  rangeStart = 0,
  rangeEnd = xml.length
): XmlSpan[] {
  return scanSpansInternal(xml, rangeStart, rangeEnd, true)
}

/** Finds outermost matching element spans inside `[rangeStart, rangeEnd)`, skipping subtrees in `skipLocalNames`. */
export function findElementSpans(
  xml: string,
  targetLocalNames: ReadonlySet<string>,
  options: { rangeStart?: number; rangeEnd?: number; skipLocalNames?: ReadonlySet<string> } = {}
): XmlSpan[] {
  return scanSpansInternal(
    xml,
    options.rangeStart ?? 0,
    options.rangeEnd ?? xml.length,
    false,
    targetLocalNames,
    options.skipLocalNames
  )
}

/** Splices non-overlapping byte-exact edits in a single forward pass. */
export function applySpanEdits(xml: string, edits: readonly XmlTextEdit[]): string {
  if (edits.length === 0) {
    return xml
  }
  const sorted = [...edits].sort((a, b) => a.start - b.start || a.end - b.end)
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i]!.start < sorted[i - 1]!.end) {
      throw new Error('Internal XML edit overlap detected.')
    }
  }
  const chunks: string[] = []
  let cursor = 0
  for (const edit of sorted) {
    if (edit.start > cursor) {
      chunks.push(xml.slice(cursor, edit.start))
    }
    if (edit.replacement) {
      chunks.push(edit.replacement)
    }
    cursor = edit.end
  }
  if (cursor < xml.length) {
    chunks.push(xml.slice(cursor))
  }
  return chunks.join('')
}
