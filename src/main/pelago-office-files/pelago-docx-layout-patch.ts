// Validates `layout` patch options (matching create_document frontmatter) and builds OOXML pPr/rPr updates.
import {
  DOCX_FIRST_LINE_INDENT_RANGE,
  DOCX_FONT_SIZE_RANGE,
  DOCX_LINE_SPACING_RANGE,
  DOCX_MARGINS_RANGE,
  DOCX_OPTION_KEYS,
  DOCX_SPACE_AFTER_RANGE,
  MAX_HEADER_FOOTER_CHARS,
  type DocxAlign,
  type DocxHeadingAlign,
  type DocxOrientation,
  type DocxPageSpec,
  type DocxPaper
} from './pelago-docx-options'
import {
  PPR_ORDER,
  removeTagAttr,
  RPR_ORDER,
  upsertOrderedChild,
  upsertTagAttr
} from './pelago-docx-xml-mutate'
import { findDirectChildSpans } from './pelago-docx-xml-span'
import { OfficeInputError } from './pelago-office-xml'

const ALLOWED_KEYS: ReadonlySet<string> = new Set(DOCX_OPTION_KEYS)
const ALLOWED_ALIGN: ReadonlySet<string> = new Set(['left', 'center', 'right', 'justify'])
const ALLOWED_HEADING_ALIGN: ReadonlySet<string> = new Set(['left', 'center'])
const PAPER_TWIPS: Readonly<Record<DocxPaper, readonly [number, number]>> = {
  A4: [11_906, 16_838],
  Letter: [12_240, 15_840]
}

export type DocxLayoutPatch = {
  fontSizePt?: number
  lineSpacing?: number
  spaceAfterPt?: number
  firstLineIndentChars?: number
  align?: DocxAlign
  headingAlign?: DocxHeadingAlign
  marginsCm?: number
  marginTwips?: number
  page?: DocxPageSpec
  header?: string
  footer?: string
  pageNumbers?: boolean
}

function parsePatchNumber(
  key: string,
  raw: unknown,
  unit: string,
  range: readonly [number, number],
  changeNumber: number
): number {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim()
        ? Number(raw.trim())
        : Number.NaN
  if (!Number.isFinite(num) || num < range[0] || num > range[1]) {
    throw new OfficeInputError(
      `Change #${changeNumber} (layout): "${key}" must be a number between ${range[0]} and ${range[1]} (${unit}).`
    )
  }
  return num
}

function parsePatchPage(raw: unknown, changeNumber: number): DocxPageSpec {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new OfficeInputError(
      `Change #${changeNumber} (layout): "page" must be A4 or Letter with portrait or landscape.`
    )
  }
  const tokens = raw.trim().toLowerCase().split(/\s+/).filter(Boolean)
  let paper: DocxPaper | undefined
  let orientation: DocxOrientation | undefined
  for (const tok of tokens) {
    if (tok === 'a4' && !paper) { paper = 'A4' }
    else if (tok === 'letter' && !paper) { paper = 'Letter' }
    else if ((tok === 'portrait' || tok === 'landscape') && !orientation) { orientation = tok }
    else {
      throw new OfficeInputError(
        `Change #${changeNumber} (layout): "page" does not support "${raw}". Use A4 or Letter with portrait or landscape.`
      )
    }
  }
  const p = paper ?? 'A4'
  const o = orientation ?? 'portrait'
  const [w, h] = PAPER_TWIPS[p]
  return { paper: p, orientation: o, widthTwips: o === 'landscape' ? h : w, heightTwips: o === 'landscape' ? w : h }
}

/** Validates a JSON `layout` patch object with the exact option names and bounds of `create_document`. */
export function parseDocxLayoutPatch(raw: Record<string, unknown>, changeNumber: number): DocxLayoutPatch {
  const keys = Object.keys(raw)
  if (keys.length === 0) {
    throw new OfficeInputError(`Change #${changeNumber} (layout): provide at least one layout option.`)
  }
  const unknown = keys.filter((k) => !ALLOWED_KEYS.has(k))
  if (unknown.length > 0) {
    throw new OfficeInputError(
      `Change #${changeNumber} (layout): unknown option ${unknown.map((k) => `"${k}"`).join(', ')}. Supported options: ${DOCX_OPTION_KEYS.join(', ')}.`
    )
  }
  const patch: DocxLayoutPatch = {}
  if (raw.font_size !== undefined) {
    patch.fontSizePt = parsePatchNumber('font_size', raw.font_size, 'pt', DOCX_FONT_SIZE_RANGE, changeNumber)
  }
  if (raw.line_spacing !== undefined) {
    patch.lineSpacing = parsePatchNumber('line_spacing', raw.line_spacing, 'multiplier', DOCX_LINE_SPACING_RANGE, changeNumber)
  }
  if (raw.space_after !== undefined) {
    patch.spaceAfterPt = parsePatchNumber('space_after', raw.space_after, 'pt', DOCX_SPACE_AFTER_RANGE, changeNumber)
  }
  if (raw.first_line_indent !== undefined) {
    patch.firstLineIndentChars = parsePatchNumber('first_line_indent', raw.first_line_indent, 'chars', DOCX_FIRST_LINE_INDENT_RANGE, changeNumber)
  }
  if (raw.align !== undefined) {
    const v = typeof raw.align === 'string' ? raw.align.trim().toLowerCase() : ''
    if (!ALLOWED_ALIGN.has(v)) {
      throw new OfficeInputError(`Change #${changeNumber} (layout): "align" must be left, center, right, or justify.`)
    }
    patch.align = v as DocxAlign
  }
  if (raw.heading_align !== undefined) {
    const v = typeof raw.heading_align === 'string' ? raw.heading_align.trim().toLowerCase() : ''
    if (!ALLOWED_HEADING_ALIGN.has(v)) {
      throw new OfficeInputError(`Change #${changeNumber} (layout): "heading_align" must be left or center.`)
    }
    patch.headingAlign = v as DocxHeadingAlign
  }
  if (raw.margins !== undefined) {
    patch.marginsCm = parsePatchNumber('margins', raw.margins, 'cm', DOCX_MARGINS_RANGE, changeNumber)
    patch.marginTwips = Math.round((patch.marginsCm / 2.54) * 1_440)
  }
  if (raw.page !== undefined) {
    patch.page = parsePatchPage(raw.page, changeNumber)
  }
  for (const hfKey of ['header', 'footer'] as const) {
    if (raw[hfKey] !== undefined) {
      if (typeof raw[hfKey] !== 'string' || /[\r\n]/.test(raw[hfKey])) {
        throw new OfficeInputError(`Change #${changeNumber} (layout): "${hfKey}" must be a single line of text (or "" to clear).`)
      }
      const trimmed = raw[hfKey].trim()
      if (trimmed.length > MAX_HEADER_FOOTER_CHARS) {
        throw new OfficeInputError(`Change #${changeNumber} (layout): "${hfKey}" exceeds ${MAX_HEADER_FOOTER_CHARS} characters.`)
      }
      patch[hfKey] = trimmed
    }
  }
  if (raw.page_numbers !== undefined) {
    if (typeof raw.page_numbers !== 'boolean') {
      throw new OfficeInputError(`Change #${changeNumber} (layout): "page_numbers" must be true or false.`)
    }
    patch.pageNumbers = raw.page_numbers
  }
  return patch
}

export function updateRPrSize(rPrXml: string, halfPt: number): string {
  let next = upsertOrderedChild(rPrXml, 'w:rPr', 'sz', `<w:sz w:val="${halfPt}"/>`, RPR_ORDER)
  next = upsertOrderedChild(next, 'w:rPr', 'szCs', `<w:szCs w:val="${halfPt}"/>`, RPR_ORDER)
  return next
}

export function updatePPrXml(
  pPrXml: string,
  updates: {
    line?: number
    after?: number
    firstLine?: { twips: number; chars: number }
    jc?: string
    szHalfPt?: number
  }
): string {
  let next = pPrXml
  const directOf = (xml: string) => {
    const openEnd = xml.indexOf('>') + 1
    const closeStart = xml.endsWith('/>') ? openEnd : xml.lastIndexOf('</w:pPr>')
    return closeStart > openEnd ? findDirectChildSpans(xml, openEnd, closeStart) : []
  }
  if (updates.line !== undefined || updates.after !== undefined) {
    const existing = directOf(next).find((c) => c.localName === 'spacing')
    let tag = existing ? next.slice(existing.start, existing.end) : '<w:spacing/>'
    if (updates.line !== undefined) {
      tag = upsertTagAttr(upsertTagAttr(tag, 'w:line', String(updates.line)), 'w:lineRule', 'auto')
    }
    if (updates.after !== undefined) {
      tag = removeTagAttr(upsertTagAttr(tag, 'w:after', String(updates.after)), 'w:afterAutospacing')
    }
    next = upsertOrderedChild(next, 'w:pPr', 'spacing', tag, PPR_ORDER)
  }
  if (updates.firstLine) {
    const existing = directOf(next).find((c) => c.localName === 'ind')
    let tag = existing ? next.slice(existing.start, existing.end) : '<w:ind/>'
    tag = upsertTagAttr(tag, 'w:firstLine', String(updates.firstLine.twips))
    tag = upsertTagAttr(tag, 'w:firstLineChars', String(updates.firstLine.chars))
    next = upsertOrderedChild(next, 'w:pPr', 'ind', tag, PPR_ORDER)
  }
  if (updates.jc) {
    next = upsertOrderedChild(next, 'w:pPr', 'jc', `<w:jc w:val="${updates.jc}"/>`, PPR_ORDER)
  }
  if (updates.szHalfPt !== undefined) {
    const existing = directOf(next).find((c) => c.localName === 'rPr')
    if (existing) {
      const updatedRPr = updateRPrSize(next.slice(existing.start, existing.end), updates.szHalfPt)
      next = next.slice(0, existing.start) + updatedRPr + next.slice(existing.end)
    }
  }
  return next
}
