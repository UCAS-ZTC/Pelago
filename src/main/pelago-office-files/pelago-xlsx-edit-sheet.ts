// Mutable in-memory worksheet model with total-row detection, reference shifting & surgical XML splicing.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { cellName } from './pelago-xlsx-cells'
import {
  parseA1Bounds,
  parseColsXml,
  parseMergesXml,
  serializeColsXml,
  serializeMergesXml,
  shiftColsOnDelete,
  shiftColsOnInsert,
  type ColSpanDef
} from './pelago-xlsx-edit-cols'
import {
  detectSheetAppendTarget,
  shiftAutoFilterXml,
  shiftConditionalFormattingXml,
  shiftDataValidationsXml,
  shiftHyperlinksXml,
  type AppendTargetResult
} from './pelago-xlsx-edit-sheet-extras'
import {
  parseSheetDataXml,
  serializeSheetDataXml,
  type EditableCell,
  type EditableRow
} from './pelago-xlsx-edit-sheet-xml'
import type { EditableSharedStrings } from './pelago-xlsx-edit-strings'
import type { EditableStyleSheet } from './pelago-xlsx-edit-styles'
import { shiftA1Range, shiftFormulaReferences, type RefShiftOp } from './pelago-xlsx-ref-shift'
import {
  applyXmlSplices,
  findDirectChildSpans,
  findRootElementSpan,
  insertBySchemaOrder,
  removeXmlAttr,
  WORKSHEET_CHILD_ORDER,
  type XmlSplice
} from './pelago-xlsx-xml-splice'

export type { AppendTargetResult, EditableCell, EditableRow }

export class EditableSheet {
  name: string
  readonly path: string
  readonly originalXml: string
  readonly rows: Map<number, EditableRow>
  cols: ColSpanDef[] = []
  merges: string[] = []
  autoFilterXml: string | null = null
  conditionalFormattings: string[] = []
  dataValidationsXml: string | null = null
  hyperlinksXml: string | null = null
  readonly forcedDateColStyles = new Map<number, number>()
  dirty = false
  colsDirty = false
  mergesDirty = false
  autoFilterDirty = false
  cfDirty = false
  dvDirty = false
  hyperlinksDirty = false

  constructor(name: string, path: string, xml: string, sharedStrings: EditableSharedStrings) {
    this.name = name
    this.path = path
    this.originalXml = xml
    this.rows = new Map()
    const root = findRootElementSpan(xml)
    if (!root?.inner) { return }
    for (const child of findDirectChildSpans(root.inner)) {
      if (child.localName === 'cols') { this.cols = parseColsXml(child.inner) }
      else if (child.localName === 'mergeCells') { this.merges = parseMergesXml(child.inner) }
      else if (child.localName === 'autoFilter') { this.autoFilterXml = root.inner.slice(child.start, child.end) }
      else if (child.localName === 'conditionalFormatting') {
        this.conditionalFormattings.push(root.inner.slice(child.start, child.end))
      } else if (child.localName === 'dataValidations') {
        this.dataValidationsXml = root.inner.slice(child.start, child.end)
      } else if (child.localName === 'hyperlinks') {
        this.hyperlinksXml = root.inner.slice(child.start, child.end)
      } else if (child.localName === 'sheetData' && child.inner) {
        for (const [r, row] of parseSheetDataXml(child.inner, sharedStrings)) {
          this.rows.set(r, row)
        }
      }
    }
  }

  maxRowNum(): number {
    let max = 0
    for (const [r, row] of this.rows) {
      if (r > max && [...row.cells.values()].some((c) => c.kind !== 'blank')) { max = r }
    }
    return max
  }

  maxColCount(): number {
    let max = 0
    for (const row of this.rows.values()) {
      for (const [col, cell] of row.cells) {
        if (cell.kind !== 'blank' && col + 1 > max) { max = col + 1 }
      }
    }
    return max
  }

  getCell(row1: number, col0: number): EditableCell | undefined {
    return this.rows.get(row1)?.cells.get(col0)
  }

  ensureRow(row1: number): EditableRow {
    let row = this.rows.get(row1)
    if (!row) {
      row = { rowNum: row1, extraAttrs: '', cells: new Map() }
      this.rows.set(row1, row)
    }
    return row
  }

  detectTitleBannerRows(): number {
    let count = 0
    for (let r = 1; r <= 10; r += 1) {
      const hasBanner = this.merges.some((ref) => {
        const b = parseA1Bounds(ref)
        return b !== null && b.left === 0 && b.right >= 1 && b.top === r && b.bottom === r
      })
      if (!hasBanner) { break }
      count += 1
    }
    return count
  }

  detectHeaderRow(): number {
    return this.detectTitleBannerRows() + 1
  }

  detectDateColumnStyle(col0: number, styles: EditableStyleSheet): number | null {
    const forced = this.forcedDateColStyles.get(col0)
    if (forced !== undefined) { return forced }
    const headerRow = this.detectHeaderRow()
    const counts = new Map<number, number>()
    let totalData = 0
    for (const [rowNum, row] of this.rows) {
      if (rowNum <= headerRow) { continue }
      const cell = row.cells.get(col0)
      if (!cell || cell.kind === 'blank') { continue }
      if (cell.styleIdx !== undefined && styles.isDateStyle(cell.styleIdx)) {
        counts.set(cell.styleIdx, (counts.get(cell.styleIdx) ?? 0) + 1)
      }
      if (cell.kind === 'number' || cell.kind === 'formula') { totalData += 1 }
    }
    let bestStyle: number | null = null
    let bestCount = 0
    for (const [s, n] of counts) {
      if (n > bestCount) { bestStyle = s; bestCount = n }
    }
    if (bestStyle !== null && bestCount >= 1 && (totalData === 0 || bestCount / totalData >= 0.5)) {
      return bestStyle
    }
    for (const colDef of this.cols) {
      if (col0 + 1 >= colDef.min && col0 + 1 <= colDef.max) {
        const s = Number.parseInt(extractXmlAttr(colDef.attrs, 'style') ?? '', 10)
        if (Number.isInteger(s) && styles.isDateStyle(s)) { return s }
      }
    }
    return null
  }

  detectAppendTarget(): AppendTargetResult {
    return detectSheetAppendTarget(this.name, this.rows, this.merges, this.maxRowNum())
  }

  applyRefShift(
    op: RefShiftOp,
    sheetOrder: readonly string[],
    options: { expandTitleBanner?: boolean; expandAutoFilterRight?: boolean } = {}
  ): string[] {
    const refErrors: string[] = []
    const isSelf = op.kind !== 'rename_sheet' && op.sheet.toLowerCase() === this.name.toLowerCase()
    for (const [rowNum, row] of this.rows) {
      if (isSelf && (op.kind === 'insert_col' || op.kind === 'delete_col')) {
        row.extraAttrs = removeXmlAttr(row.extraAttrs, 'spans')
      }
      for (const cell of row.cells.values()) {
        if (cell.kind !== 'formula' || !cell.formula) { continue }
        const shifted = shiftFormulaReferences(cell.formula, this.name, op, sheetOrder)
        if (shifted.changed) {
          cell.formula = shifted.formula
          cell.cacheStale = true
          this.dirty = true
          if (shifted.refError) {
            cell.introducedRefError = true
            refErrors.push(`${this.name}!${cellName(rowNum - 1, cell.col)} (=${shifted.formula})`)
          }
        }
      }
    }
    if (isSelf) {
      if (op.kind === 'insert_col') {
        this.cols = shiftColsOnInsert(this.cols, op.at + 1)
        this.colsDirty = true
        this.dirty = true
      } else if (op.kind === 'delete_col') {
        this.cols = shiftColsOnDelete(this.cols, op.col + 1)
        this.colsDirty = true
        this.dirty = true
      }
      if (this.merges.length > 0) {
        const nextMerges: string[] = []
        let mChanged = false
        for (const ref of this.merges) {
          const b = parseA1Bounds(ref)
          const isTopBanner =
            options.expandTitleBanner === true &&
            op.kind === 'insert_col' &&
            b !== null &&
            b.top <= 2 &&
            b.left === 0 &&
            b.top === b.bottom &&
            b.right === op.at - 1
          const s = shiftA1Range(ref, isTopBanner ? { ...op, expandEndCol: op.at - 1 } : op, { dropIfSingleCell: true })
          if (s.changed) { mChanged = true }
          if (s.ref) { nextMerges.push(s.ref) }
        }
        if (mChanged) { this.merges = nextMerges; this.mergesDirty = true; this.dirty = true }
      }
      if (this.autoFilterXml) {
        const afOp = options.expandAutoFilterRight === true && op.kind === 'insert_col' ? { ...op, expandEndCol: op.at - 1 } : op
        const af = shiftAutoFilterXml(this.autoFilterXml, afOp)
        if (af.changed) { this.autoFilterXml = af.xml; this.autoFilterDirty = true; this.dirty = true }
      }
    }
    if (this.conditionalFormattings.length > 0) {
      const nextCf: string[] = []
      let cfChanged = false
      for (const cfXml of this.conditionalFormattings) {
        const res = shiftConditionalFormattingXml(cfXml, this.name, op, sheetOrder)
        if (res.changed) { cfChanged = true }
        if (res.xml) { nextCf.push(res.xml) }
        refErrors.push(...res.refErrors.map((e) => `${this.name}: ${e}`))
      }
      if (cfChanged) { this.conditionalFormattings = nextCf; this.cfDirty = true; this.dirty = true }
    }
    if (this.dataValidationsXml) {
      const res = shiftDataValidationsXml(this.dataValidationsXml, this.name, op, sheetOrder)
      if (res.changed) { this.dataValidationsXml = res.xml; this.dvDirty = true; this.dirty = true }
      refErrors.push(...res.refErrors.map((e) => `${this.name}: ${e}`))
    }
    if (this.hyperlinksXml) {
      const res = shiftHyperlinksXml(this.hyperlinksXml, this.name, op, sheetOrder)
      if (res.changed) { this.hyperlinksXml = res.xml; this.hyperlinksDirty = true; this.dirty = true }
    }
    return refErrors
  }

  serializeXml(sharedStrings: EditableSharedStrings): string {
    if (!this.dirty) { return this.originalXml }
    const root = findRootElementSpan(this.originalXml)
    if (!root || root.inner === null) { return this.originalXml }
    let inner = root.inner
    const replaceSingle = (localName: string, nextXml: string | null): void => {
      const span = findDirectChildSpans(inner, new Set([localName]))[0]
      if (span) { inner = `${inner.slice(0, span.start)}${nextXml ?? ''}${inner.slice(span.end)}` }
      else if (nextXml) { inner = insertBySchemaOrder(inner, WORKSHEET_CHILD_ORDER, localName, nextXml) }
    }
    const maxR = Math.max(1, this.maxRowNum())
    const maxC = Math.max(1, this.maxColCount())
    if (findDirectChildSpans(inner, new Set(['dimension'])).length > 0) {
      replaceSingle('dimension', `<dimension ref="A1:${cellName(maxR - 1, maxC - 1)}"/>`)
    }
    if (this.colsDirty) { replaceSingle('cols', serializeColsXml(this.cols) || null) }
    replaceSingle('sheetData', serializeSheetDataXml(this.rows, sharedStrings))
    if (this.autoFilterDirty) { replaceSingle('autoFilter', this.autoFilterXml) }
    if (this.mergesDirty) { replaceSingle('mergeCells', serializeMergesXml(this.merges) || null) }
    if (this.cfDirty) {
      const splices: XmlSplice[] = findDirectChildSpans(inner, new Set(['conditionalFormatting'])).map((s) => ({
        start: s.start,
        end: s.end,
        replacement: ''
      }))
      inner = applyXmlSplices(inner, splices)
      if (this.conditionalFormattings.length > 0) {
        inner = insertBySchemaOrder(inner, WORKSHEET_CHILD_ORDER, 'conditionalFormatting', this.conditionalFormattings.join(''))
      }
    }
    if (this.dvDirty) { replaceSingle('dataValidations', this.dataValidationsXml) }
    if (this.hyperlinksDirty) { replaceSingle('hyperlinks', this.hyperlinksXml) }
    return `${this.originalXml.slice(0, root.openEnd)}${inner}${this.originalXml.slice(root.closeStart)}`
  }
}
