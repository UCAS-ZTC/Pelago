// Surgical append-only xl/styles.xml editor preserving all existing style indices and themes verbatim.
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  parseExcelWorkbookDateStyles,
  type ExcelDateStyleKind
} from '../pelago-grounding/pelago-xlsx-dates'
import { escapeOfficeXml, OFFICE_XML_HEADER } from './pelago-office-xml'
import {
  appendCellLookXf,
  ensureAddSheetPalette,
  type AddSheetPalette,
  type StyleSheetAppender
} from './pelago-xlsx-edit-styles-add'
import { SHEET_NS, type CellLook } from './pelago-xlsx-styles'
import {
  findDirectChildSpans,
  findRootElementSpan,
  insertBySchemaOrder,
  removeXmlAttr,
  setXmlAttr,
  STYLESHEET_CHILD_ORDER
} from './pelago-xlsx-xml-splice'

const BUILT_IN_FORMATS: Readonly<Record<string, number>> = {
  '0': 1,
  '0.00': 2,
  '#,##0': 3,
  '#,##0.00': 4,
  '0%': 9,
  '0.00%': 10
}
const FIRST_CUSTOM_FMT_ID = 164

const MINIMAL_STYLES_XML =
  `${OFFICE_XML_HEADER}<styleSheet xmlns="${SHEET_NS}">` +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '</styleSheet>'

function readSectionItems(innerXml: string, sectionName: string, itemName: string): string[] {
  const sec = findDirectChildSpans(innerXml, new Set([sectionName]))[0]
  if (!sec?.inner) { return [] }
  return findDirectChildSpans(sec.inner, new Set([itemName])).map((el) =>
    sec.inner!.slice(el.start, el.end)
  )
}

function replaceOrInsertSection(innerXml: string, sectionName: string, items: readonly string[]): string {
  const sec = findDirectChildSpans(innerXml, new Set([sectionName]))[0]
  const built = `<${sectionName} count="${items.length}">${items.join('')}</${sectionName}>`
  if (sec) { return `${innerXml.slice(0, sec.start)}${built}${innerXml.slice(sec.end)}` }
  return insertBySchemaOrder(innerXml, STYLESHEET_CHILD_ORDER, sectionName, built)
}

function rewriteXfAttributes(xfXml: string, mutate: (attrs: string) => string): string {
  const span = findRootElementSpan(xfXml)
  if (!span) { return xfXml }
  const nextAttrs = mutate(span.attrs)
  return span.inner === null
    ? `<${span.tagName}${nextAttrs}/>`
    : `<${span.tagName}${nextAttrs}>${span.inner}</${span.tagName}>`
}

/** Appends new numFmts/fonts/fills/borders/cellXfs without shifting any existing style index `0..N-1`. */
export class EditableStyleSheet {
  private readonly originalXml: string | null
  private readonly baseXml: string
  private readonly numFmts: string[] = []
  private readonly customFmtByCode = new Map<string, number>()
  private readonly fonts: string[] = []
  private readonly fills: string[] = []
  private readonly borders: string[] = []
  private readonly cellXfs: string[] = []
  private readonly dateStyles = new Map<number, ExcelDateStyleKind>()
  private readonly cloneCache = new Map<string, number>()
  private readonly lookCache = new Map<string, number>()
  private readonly hasCellStyleXfs: boolean
  private maxNumFmtId = FIRST_CUSTOM_FMT_ID - 1
  private dirtyNumFmts = false
  private dirtyFonts = false
  private dirtyFills = false
  private dirtyBorders = false
  private dirtyXfs = false
  private addSheetPalette: AddSheetPalette | null = null

  constructor(wbXml: string | null, stylesXml: string | null) {
    this.originalXml = stylesXml
    this.baseXml = stylesXml ?? MINIMAL_STYLES_XML
    for (const [idx, kind] of parseExcelWorkbookDateStyles(wbXml, stylesXml).styleDateKinds) {
      this.dateStyles.set(idx, kind)
    }
    const root = findRootElementSpan(this.baseXml)
    if (!root?.inner) {
      this.hasCellStyleXfs = false
      return
    }
    this.hasCellStyleXfs = readSectionItems(root.inner, 'cellStyleXfs', 'xf').length > 0
    this.numFmts.push(...readSectionItems(root.inner, 'numFmts', 'numFmt'))
    for (const item of this.numFmts) {
      const span = findRootElementSpan(item)
      if (!span) { continue }
      const id = Number.parseInt(extractXmlAttr(span.attrs, 'numFmtId') ?? '', 10)
      const code = extractXmlAttr(span.attrs, 'formatCode')
      if (Number.isInteger(id)) {
        if (id > this.maxNumFmtId) { this.maxNumFmtId = id }
        if (code !== null && !this.customFmtByCode.has(code)) { this.customFmtByCode.set(code, id) }
      }
    }
    this.fonts.push(...readSectionItems(root.inner, 'fonts', 'font'))
    this.fills.push(...readSectionItems(root.inner, 'fills', 'fill'))
    this.borders.push(...readSectionItems(root.inner, 'borders', 'border'))
    this.cellXfs.push(...readSectionItems(root.inner, 'cellXfs', 'xf'))
    if (this.cellXfs.length === 0) {
      this.cellXfs.push(
        this.hasCellStyleXfs
          ? '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
          : '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>'
      )
    }
  }

  get isDirty(): boolean {
    return this.dirtyNumFmts || this.dirtyFonts || this.dirtyFills || this.dirtyBorders || this.dirtyXfs
  }

  get existedOriginally(): boolean {
    return this.originalXml !== null
  }

  isDateStyle(styleIdx: number | undefined): boolean {
    return styleIdx !== undefined && this.dateStyles.has(styleIdx)
  }

  getNumFmtId(styleIdx: number | undefined): number {
    const xf = this.cellXfs[styleIdx ?? 0]
    if (!xf) { return 0 }
    const span = findRootElementSpan(xf)
    const id = span ? Number.parseInt(extractXmlAttr(span.attrs, 'numFmtId') ?? '0', 10) : 0
    return Number.isInteger(id) ? id : 0
  }

  ensureNumFmtId(code: string | undefined): number {
    if (!code) { return 0 }
    const builtIn = BUILT_IN_FORMATS[code]
    if (builtIn !== undefined) { return builtIn }
    const existing = this.customFmtByCode.get(code)
    if (existing !== undefined) { return existing }
    const id = Math.max(FIRST_CUSTOM_FMT_ID, this.maxNumFmtId + 1)
    this.maxNumFmtId = id
    this.customFmtByCode.set(code, id)
    this.numFmts.push(`<numFmt numFmtId="${id}" formatCode="${escapeOfficeXml(code)}"/>`)
    this.dirtyNumFmts = true
    return id
  }

  cloneWithNumberFormat(baseStyleIdx: number | undefined, formatCode: string, isDate: boolean): number {
    const base = baseStyleIdx !== undefined && baseStyleIdx < this.cellXfs.length ? baseStyleIdx : 0
    const key = `fmt:${base}:${formatCode}`
    const cached = this.cloneCache.get(key)
    if (cached !== undefined) { return cached }
    const fmtId = this.ensureNumFmtId(formatCode)
    const nextXf = rewriteXfAttributes(this.cellXfs[base]!, (attrs) =>
      setXmlAttr(setXmlAttr(attrs, 'numFmtId', String(fmtId)), 'applyNumberFormat', '1')
    )
    const idx = this.cellXfs.length
    this.cellXfs.push(nextXf)
    this.dirtyXfs = true
    this.cloneCache.set(key, idx)
    if (isDate) { this.dateStyles.set(idx, formatCode.includes(':') ? 'datetime' : 'date') }
    return idx
  }

  cloneWithGeneralFormat(baseStyleIdx: number | undefined): number | undefined {
    if (baseStyleIdx === undefined || baseStyleIdx >= this.cellXfs.length) { return undefined }
    if (this.getNumFmtId(baseStyleIdx) === 0 && !this.isDateStyle(baseStyleIdx)) { return baseStyleIdx }
    const key = `gen:${baseStyleIdx}`
    const cached = this.cloneCache.get(key)
    if (cached !== undefined) { return cached }
    const nextXf = rewriteXfAttributes(this.cellXfs[baseStyleIdx]!, (attrs) =>
      removeXmlAttr(setXmlAttr(attrs, 'numFmtId', '0'), 'applyNumberFormat')
    )
    const idx = this.cellXfs.length
    this.cellXfs.push(nextXf)
    this.dirtyXfs = true
    this.cloneCache.set(key, idx)
    return idx
  }

  cloneWithQuotePrefix(baseStyleIdx: number | undefined): number {
    const base = baseStyleIdx !== undefined && baseStyleIdx < this.cellXfs.length ? baseStyleIdx : 0
    const key = `qp:${base}`
    const cached = this.cloneCache.get(key)
    if (cached !== undefined) { return cached }
    const nextXf = rewriteXfAttributes(this.cellXfs[base]!, (attrs) =>
      setXmlAttr(attrs, 'quotePrefix', '1')
    )
    const idx = this.cellXfs.length
    this.cellXfs.push(nextXf)
    this.dirtyXfs = true
    this.cloneCache.set(key, idx)
    const dateKind = this.dateStyles.get(base)
    if (dateKind) { this.dateStyles.set(idx, dateKind) }
    return idx
  }

  /** `SheetWriter`-compatible style allocator for `add_sheet`, appending cleanly to existing styles. */
  indexOf(look: CellLook): number {
    const key = JSON.stringify([
      look.title ?? '',
      Boolean(look.header),
      Boolean(look.total),
      Boolean(look.wrap),
      look.valign ?? '',
      Boolean(look.literal),
      look.numberFormat ?? ''
    ])
    const known = this.lookCache.get(key)
    if (known !== undefined) { return known }
    const appender: StyleSheetAppender = {
      appendFont: (xml) => { this.dirtyFonts = true; this.fonts.push(xml); return this.fonts.length - 1 },
      appendFill: (xml) => { this.dirtyFills = true; this.fills.push(xml); return this.fills.length - 1 },
      appendBorder: (xml) => { this.dirtyBorders = true; this.borders.push(xml); return this.borders.length - 1 },
      appendCellXf: (xml, dateKind) => {
        this.dirtyXfs = true
        this.cellXfs.push(xml)
        const i = this.cellXfs.length - 1
        if (dateKind) { this.dateStyles.set(i, dateKind) }
        return i
      },
      ensureNumFmtId: (code) => this.ensureNumFmtId(code),
      hasCellStyleXfs: this.hasCellStyleXfs
    }
    this.addSheetPalette = ensureAddSheetPalette(this.addSheetPalette, appender)
    const idx = appendCellLookXf(look, this.addSheetPalette, appender)
    this.lookCache.set(key, idx)
    return idx
  }

  formatCodeOf(styleIdx: number | undefined): string | undefined {
    const id = this.getNumFmtId(styleIdx)
    for (const [code, builtInId] of Object.entries(BUILT_IN_FORMATS)) {
      if (builtInId === id) { return code }
    }
    for (const [code, customId] of this.customFmtByCode) {
      if (customId === id) { return decodeXmlEntities(code) }
    }
    return undefined
  }

  toXml(): string {
    if (!this.isDirty && this.originalXml !== null) { return this.originalXml }
    const root = findRootElementSpan(this.baseXml)
    if (!root || root.inner === null) { return this.baseXml }
    let inner = root.inner
    if (this.dirtyNumFmts) { inner = replaceOrInsertSection(inner, 'numFmts', this.numFmts) }
    if (this.dirtyFonts) { inner = replaceOrInsertSection(inner, 'fonts', this.fonts) }
    if (this.dirtyFills) { inner = replaceOrInsertSection(inner, 'fills', this.fills) }
    if (this.dirtyBorders) { inner = replaceOrInsertSection(inner, 'borders', this.borders) }
    if (this.dirtyXfs) { inner = replaceOrInsertSection(inner, 'cellXfs', this.cellXfs) }
    return `${this.baseXml.slice(0, root.openEnd)}${inner}${this.baseXml.slice(root.closeStart)}`
  }
}
