// Attribute mutators, OOXML schema-ordered property inserters, and root namespace declarations.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  findDirectChildSpans,
  findElementSpans,
  isXmlSpace,
  scanXmlNameEnd
} from './pelago-docx-xml-span'
import { escapeOfficeXml } from './pelago-office-xml'

export const PPR_ORDER = [
  'pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr',
  'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap',
  'overflowPunct', 'topLinePunct', 'autoSpaceDE', 'autoSpaceDN', 'bidi', 'adjustRightInd',
  'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap',
  'jc', 'textDirection', 'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId',
  'cnfStyle', 'rPr', 'sectPr', 'pPrChange'
] as const

export const RPR_ORDER = [
  'rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike',
  'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden',
  'color', 'spacing', 'w', 'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect',
  'bdr', 'shd', 'fitText', 'vertAlign', 'rtl', 'cs', 'em', 'lang',
  'eastAsianLayout', 'specVanish', 'oMath', 'rPrChange'
] as const

export const SECTPR_ORDER = [
  'headerReference', 'footerReference', 'footnotePr', 'endnotePr', 'type', 'pgSz', 'pgMar',
  'paperSrc', 'pgBorders', 'lnNumType', 'pgNumType', 'cols', 'formProt', 'vAlign', 'noEndnote',
  'titlePg', 'textDirection', 'bidi', 'rtlGutter', 'docGrid', 'printerSettings', 'sectPrChange'
] as const

export const STYLE_ORDER = [
  'name', 'aliases', 'basedOn', 'next', 'link', 'autoRedefine', 'hidden', 'uiPriority',
  'semiHidden', 'unhideWhenUsed', 'qFormat', 'locked', 'personal', 'personalCompose',
  'personalReply', 'rsid', 'pPr', 'rPr', 'tblPr', 'trPr', 'tcPr', 'tblStylePr'
] as const

function findAttrSpan(tagXml: string, attrName: string): { start: number; end: number } | null {
  const nameEnd = scanXmlNameEnd(tagXml, 1, tagXml.length)
  let i = nameEnd
  const limit = tagXml.endsWith('/>') ? tagXml.length - 2 : tagXml.length - 1
  while (i < limit) {
    while (i < limit && isXmlSpace(tagXml.charCodeAt(i))) {
      i += 1
    }
    const attrStart = i
    const end = scanXmlNameEnd(tagXml, i, limit)
    if (end === attrStart) {
      i += 1
      continue
    }
    const name = tagXml.slice(attrStart, end)
    i = end
    while (i < limit && isXmlSpace(tagXml.charCodeAt(i))) {
      i += 1
    }
    if (i >= limit || tagXml.charCodeAt(i) !== 61) {
      continue
    }
    i += 1
    while (i < limit && isXmlSpace(tagXml.charCodeAt(i))) {
      i += 1
    }
    const q = i < limit ? tagXml.charCodeAt(i) : 0
    if (q !== 34 && q !== 39) {
      continue
    }
    const valEnd = tagXml.indexOf(q === 34 ? '"' : "'", i + 1)
    if (valEnd === -1 || valEnd >= limit) {
      break
    }
    if (name === attrName) {
      return { start: attrStart, end: valEnd + 1 }
    }
    i = valEnd + 1
  }
  return null
}

/** Sets or adds an attribute on a single XML start or self-closing tag string. */
export function upsertTagAttr(tagXml: string, attrName: string, value: string): string {
  const escaped = `${attrName}="${escapeOfficeXml(value)}"`
  const found = findAttrSpan(tagXml, attrName)
  if (found) {
    return tagXml.slice(0, found.start) + escaped + tagXml.slice(found.end)
  }
  const insertAt = tagXml.endsWith('/>') ? tagXml.length - 2 : tagXml.length - 1
  return `${tagXml.slice(0, insertAt)} ${escaped}${tagXml.slice(insertAt)}`
}

/** Removes an attribute (and its leading whitespace) from a single XML start or self-closing tag. */
export function removeTagAttr(tagXml: string, attrName: string): string {
  const found = findAttrSpan(tagXml, attrName)
  if (!found) {
    return tagXml
  }
  let start = found.start
  while (start > 0 && isXmlSpace(tagXml.charCodeAt(start - 1))) {
    start -= 1
  }
  return tagXml.slice(0, start) + tagXml.slice(found.end)
}

/** Inserts or replaces a child element inside a container XML string respecting OOXML schema order. */
export function upsertOrderedChild(
  containerXml: string,
  containerTag: string,
  childLocalName: string,
  newChildXml: string,
  order: readonly string[],
  replaceExisting = true
): string {
  const openEnd = containerXml.indexOf('>') + 1
  if (openEnd <= 0) {
    return containerXml
  }
  if (containerXml.endsWith('/>')) {
    return `${containerXml.slice(0, -2).trimEnd()}>${newChildXml}</${containerTag}>`
  }
  const closeStart = containerXml.lastIndexOf(`</${containerTag}>`)
  if (closeStart < openEnd) {
    return containerXml
  }
  const children = findDirectChildSpans(containerXml, openEnd, closeStart)
  if (replaceExisting) {
    const existing = children.find((c) => c.localName === childLocalName)
    if (existing) {
      return containerXml.slice(0, existing.start) + newChildXml + containerXml.slice(existing.end)
    }
  }
  const targetRank = order.indexOf(childLocalName)
  let insertAt = closeStart
  if (targetRank !== -1) {
    for (const child of children) {
      const rank = order.indexOf(child.localName)
      if (rank > targetRank) {
        insertAt = child.start
        break
      }
    }
  }
  return containerXml.slice(0, insertAt) + newChildXml + containerXml.slice(insertAt)
}

/** Ensures required xmlns attributes exist on `<w:document ...>` without altering existing attributes. */
export function ensureRootNamespaces(
  xml: string,
  rootLocalName: string,
  namespaces: Readonly<Record<string, string>>,
  ignorablePrefix?: string
): string {
  const root = findElementSpans(xml, new Set([rootLocalName]))[0]
  if (!root) {
    return xml
  }
  let openTag = xml.slice(root.start, root.openEnd)
  let changed = false
  for (const [prefix, uri] of Object.entries(namespaces)) {
    const attrName = `xmlns:${prefix}`
    if (extractXmlAttr(root.attrs, attrName) === null) {
      openTag = upsertTagAttr(openTag, attrName, uri)
      changed = true
    }
  }
  if (ignorablePrefix) {
    const existing = extractXmlAttr(root.attrs, 'mc:Ignorable') ?? ''
    const tokens = existing.split(/\s+/).filter(Boolean)
    if (!tokens.includes(ignorablePrefix)) {
      if (extractXmlAttr(root.attrs, 'xmlns:mc') === null) {
        openTag = upsertTagAttr(openTag, 'xmlns:mc', 'http://schemas.openxmlformats.org/markup-compatibility/2006')
      }
      openTag = upsertTagAttr(openTag, 'mc:Ignorable', [...tokens, ignorablePrefix].join(' '))
      changed = true
    }
  }
  return changed ? xml.slice(0, root.start) + openTag + xml.slice(root.openEnd) : xml
}
