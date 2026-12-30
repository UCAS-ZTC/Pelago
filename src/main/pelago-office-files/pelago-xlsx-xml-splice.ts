// Linear O(N) XML element span scanner, surgical splicer, attribute helpers, and ECMA-376 child ordering.
import { escapeOfficeXml } from './pelago-office-xml'

export type XmlElementSpan = {
  start: number
  end: number
  openEnd: number
  closeStart: number
  localName: string
  tagName: string
  attrs: string
  inner: string | null
}

export type XmlSplice = { start: number; end: number; replacement: string }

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

function splitLocalName(qname: string): string {
  const colon = qname.lastIndexOf(':')
  return colon === -1 ? qname : qname.slice(colon + 1)
}

function scanNameEnd(xml: string, start: number): number {
  let end = start
  while (end < xml.length && isNameChar(xml.charCodeAt(end))) { end += 1 }
  return end
}

function findTagEnd(xml: string, from: number): number {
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

function findMatchingClose(
  xml: string,
  localName: string,
  from: number
): { closeStart: number; closeEnd: number } | null {
  let depth = 1
  let scan = from
  const len = xml.length
  while (scan < len && depth > 0) {
    const lt = xml.indexOf('<', scan)
    if (lt === -1 || lt + 1 >= len) { break }
    const skip = skipNonTagMarkup(xml, lt)
    if (skip === -1) { break }
    if (skip >= 0) { scan = skip; continue }
    if (xml.charCodeAt(lt + 1) === 47) {
      const ce = scanNameEnd(xml, lt + 2)
      const gt = xml.indexOf('>', ce)
      if (gt === -1) { break }
      if (splitLocalName(xml.slice(lt + 2, ce)) === localName) {
        depth -= 1
        if (depth === 0) { return { closeStart: lt, closeEnd: gt } }
      }
      scan = gt + 1
      continue
    }
    const oe = scanNameEnd(xml, lt + 1)
    const gt = findTagEnd(xml, oe)
    if (gt === -1) { break }
    if (!(gt > oe && xml.charCodeAt(gt - 1) === 47) && splitLocalName(xml.slice(lt + 1, oe)) === localName) {
      depth += 1
    }
    scan = gt + 1
  }
  return null
}

function scanSpans(
  xml: string,
  targetLocalNames: ReadonlySet<string> | undefined,
  descendNonTarget: boolean
): XmlElementSpan[] {
  const out: XmlElementSpan[] = []
  let pos = 0
  const len = xml.length
  while (pos < len) {
    const lt = xml.indexOf('<', pos)
    if (lt === -1 || lt + 1 >= len) { break }
    const skip = skipNonTagMarkup(xml, lt)
    if (skip === -1) { break }
    if (skip >= 0) { pos = skip; continue }
    if (xml.charCodeAt(lt + 1) === 47) {
      const gt = xml.indexOf('>', lt + 2)
      if (gt === -1) { break }
      pos = gt + 1
      continue
    }
    const nameEnd = scanNameEnd(xml, lt + 1)
    if (nameEnd === lt + 1) { pos = lt + 1; continue }
    const tagName = xml.slice(lt + 1, nameEnd)
    const localName = splitLocalName(tagName)
    const gt = findTagEnd(xml, nameEnd)
    if (gt === -1) { break }
    const selfClosing = gt > nameEnd && xml.charCodeAt(gt - 1) === 47
    const want = !targetLocalNames || targetLocalNames.has(localName)
    if (!want && descendNonTarget) { pos = gt + 1; continue }
    const attrs = xml.slice(nameEnd, selfClosing ? gt - 1 : gt)
    if (selfClosing) {
      if (want) {
        out.push({ start: lt, end: gt + 1, openEnd: gt + 1, closeStart: -1, localName, tagName, attrs, inner: null })
      }
      pos = gt + 1
      continue
    }
    const matched = findMatchingClose(xml, localName, gt + 1)
    if (!matched) { break }
    if (want) {
      out.push({
        start: lt,
        end: matched.closeEnd + 1,
        openEnd: gt + 1,
        closeStart: matched.closeStart,
        localName,
        tagName,
        attrs,
        inner: xml.slice(gt + 1, matched.closeStart)
      })
    }
    pos = matched.closeEnd + 1
  }
  return out
}

/** Finds all top-level (direct child) elements in `xml`, optionally filtered by `targetLocalNames`. */
export function findDirectChildSpans(
  xml: string,
  targetLocalNames?: ReadonlySet<string>
): XmlElementSpan[] {
  return scanSpans(xml, targetLocalNames, false)
}

/** Finds all non-overlapping occurrences of `targetLocalNames` at any nesting depth. */
export function findAllElementSpans(
  xml: string,
  targetLocalNames: ReadonlySet<string>
): XmlElementSpan[] {
  return scanSpans(xml, targetLocalNames, true)
}

/** Returns the single root element span of an XML document, or null if malformed. */
export function findRootElementSpan(xml: string): XmlElementSpan | null {
  return findDirectChildSpans(xml)[0] ?? null
}

/** Applies non-overlapping splices to `xml` in a single linear pass. */
export function applyXmlSplices(xml: string, splices: readonly XmlSplice[]): string {
  if (splices.length === 0) { return xml }
  const sorted = [...splices].sort((a, b) => a.start - b.start || a.end - b.end)
  const chunks: string[] = []
  let cursor = 0
  for (const s of sorted) {
    if (s.start < cursor) { continue }
    if (s.start > cursor) { chunks.push(xml.slice(cursor, s.start)) }
    chunks.push(s.replacement)
    cursor = s.end
  }
  if (cursor < xml.length) { chunks.push(xml.slice(cursor)) }
  return chunks.join('')
}

function findAttrSpan(
  attrs: string,
  name: string
): { wsStart: number; valStart: number; valEnd: number } | null {
  let i = 0
  const len = attrs.length
  while (i < len) {
    const wsStart = i
    while (i < len && isSpace(attrs.charCodeAt(i))) { i += 1 }
    const nameStart = i
    i = scanNameEnd(attrs, i)
    if (i === nameStart) { i += 1; continue }
    const found = attrs.slice(nameStart, i)
    while (i < len && isSpace(attrs.charCodeAt(i))) { i += 1 }
    if (i >= len || attrs.charCodeAt(i) !== 61) { continue }
    i += 1
    while (i < len && isSpace(attrs.charCodeAt(i))) { i += 1 }
    const q = i < len ? attrs.charCodeAt(i) : 0
    if (q !== 34 && q !== 39) { continue }
    const valEnd = attrs.indexOf(q === 34 ? '"' : "'", i + 1)
    if (valEnd === -1) { break }
    if (found === name) { return { wsStart, valStart: i + 1, valEnd } }
    i = valEnd + 1
  }
  return null
}

/** Replaces or adds an XML attribute inside an attribute string, preserving all other attributes. */
export function setXmlAttr(attrs: string, name: string, value: string): string {
  const escaped = escapeOfficeXml(value)
  const hit = findAttrSpan(attrs, name)
  if (hit) {
    return `${attrs.slice(0, hit.valStart)}${escaped}${attrs.slice(hit.valEnd)}`
  }
  const trimmedEnd = attrs.trimEnd()
  return `${trimmedEnd} ${name}="${escaped}"${attrs.slice(trimmedEnd.length)}`
}

/** Removes an XML attribute from an attribute string, preserving all other attributes. */
export function removeXmlAttr(attrs: string, name: string): string {
  const hit = findAttrSpan(attrs, name)
  return hit ? `${attrs.slice(0, hit.wsStart)}${attrs.slice(hit.valEnd + 1)}` : attrs
}

/** Inserts `fragment` into a parent XML's inner content at the ECMA-376 schema position for `localName`. */
export function insertBySchemaOrder(
  innerXml: string,
  order: readonly string[],
  localName: string,
  fragment: string
): string {
  const rank = order.indexOf(localName)
  const children = findDirectChildSpans(innerXml)
  let insertPos = innerXml.length
  if (rank !== -1) {
    for (const child of children) {
      const childRank = order.indexOf(child.localName)
      if (childRank > rank) { insertPos = child.start; break }
    }
  }
  return `${innerXml.slice(0, insertPos)}${fragment}${innerXml.slice(insertPos)}`
}

export const WORKSHEET_CHILD_ORDER: readonly string[] = [
  'sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData',
  'sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter',
  'sortState', 'dataConsolidate', 'customSheetViews', 'mergeCells', 'phoneticPr',
  'conditionalFormatting', 'dataValidations', 'hyperlinks', 'printOptions',
  'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks',
  'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing',
  'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects',
  'controls', 'webPublishItems', 'tableParts', 'extLst'
]

export const WORKBOOK_CHILD_ORDER: readonly string[] = [
  'fileVersion', 'fileSharing', 'workbookPr', 'workbookProtection', 'bookViews',
  'sheets', 'functionGroups', 'externalReferences', 'definedNames', 'calcPr',
  'oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes',
  'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'
]

export const STYLESHEET_CHILD_ORDER: readonly string[] = [
  'numFmts', 'fonts', 'fills', 'borders', 'cellStyleXfs', 'cellXfs',
  'cellStyles', 'dxfs', 'tableStyles', 'colors', 'extLst'
]
