// Worksheet autoFilter, conditionalFormatting, dataValidations, and hyperlinks XML shifting.
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { escapeOfficeXml } from './pelago-office-xml'
import { parseA1Bounds } from './pelago-xlsx-edit-cols'
import type { EditableRow } from './pelago-xlsx-edit-sheet-xml'
import {
  shiftA1Range,
  shiftFormulaReferences,
  shiftSqrefList,
  type RefShiftOp
} from './pelago-xlsx-ref-shift'
import {
  applyXmlSplices,
  findAllElementSpans,
  findDirectChildSpans,
  setXmlAttr,
  type XmlSplice
} from './pelago-xlsx-xml-splice'

const FORMULA_TAGS = new Set(['formula'])
const DV_TAGS = new Set(['dataValidation'])
const DV_FORMULA_TAGS = new Set(['formula1', 'formula2'])
const HL_TAGS = new Set(['hyperlink'])
const FILTER_COL_TAGS = new Set(['filterColumn'])

/** Shifts `<autoFilter ref="...">` and inner `<filterColumn colId="...">` elements. */
export function shiftAutoFilterXml(
  rawXml: string,
  op: Exclude<RefShiftOp, { kind: 'rename_sheet' }>
): { xml: string | null; newRef: string | null; changed: boolean } {
  const root = findDirectChildSpans(rawXml)[0]
  if (!root) { return { xml: rawXml, newRef: null, changed: false } }
  const oldRef = extractXmlAttr(root.attrs, 'ref')?.trim()
  if (!oldRef) { return { xml: rawXml, newRef: null, changed: false } }
  const oldBounds = parseA1Bounds(oldRef)
  const shifted = shiftA1Range(oldRef, op, { forceExpandRange: true })
  if (!shifted.ref) { return { xml: null, newRef: null, changed: true } }
  let inner = root.inner
  let innerChanged = false
  if (inner && oldBounds && (op.kind === 'insert_col' || op.kind === 'delete_col')) {
    const splices: XmlSplice[] = []
    for (const fc of findDirectChildSpans(inner, FILTER_COL_TAGS)) {
      const colId = Number.parseInt(extractXmlAttr(fc.attrs, 'colId') ?? '', 10)
      if (!Number.isInteger(colId)) { continue }
      const absCol = oldBounds.left + colId
      if (op.kind === 'delete_col') {
        if (absCol === op.col) {
          splices.push({ start: fc.start, end: fc.end, replacement: '' })
          innerChanged = true
        } else if (absCol > op.col && op.col >= oldBounds.left) {
          const nextAttrs = setXmlAttr(fc.attrs, 'colId', String(colId - 1))
          const rep = fc.inner === null ? `<${fc.tagName}${nextAttrs}/>` : `<${fc.tagName}${nextAttrs}>${fc.inner}</${fc.tagName}>`
          splices.push({ start: fc.start, end: fc.end, replacement: rep })
          innerChanged = true
        }
      } else if (op.kind === 'insert_col' && op.at > oldBounds.left && absCol >= op.at) {
        const nextAttrs = setXmlAttr(fc.attrs, 'colId', String(colId + 1))
        const rep = fc.inner === null ? `<${fc.tagName}${nextAttrs}/>` : `<${fc.tagName}${nextAttrs}>${fc.inner}</${fc.tagName}>`
        splices.push({ start: fc.start, end: fc.end, replacement: rep })
        innerChanged = true
      }
    }
    if (splices.length > 0) { inner = applyXmlSplices(inner, splices) }
  }
  if (!shifted.changed && !innerChanged) { return { xml: rawXml, newRef: oldRef, changed: false } }
  const nextAttrs = setXmlAttr(root.attrs, 'ref', shifted.ref)
  const xml = inner === null ? `<${root.tagName}${nextAttrs}/>` : `<${root.tagName}${nextAttrs}>${inner}</${root.tagName}>`
  return { xml, newRef: shifted.ref, changed: true }
}

/** Shifts one `<conditionalFormatting sqref="...">` block and all inner `<formula>` elements. */
export function shiftConditionalFormattingXml(
  rawXml: string,
  sheetName: string,
  op: RefShiftOp,
  sheetOrder: readonly string[]
): { xml: string | null; changed: boolean; refErrors: string[] } {
  const root = findDirectChildSpans(rawXml)[0]
  if (!root) { return { xml: rawXml, changed: false, refErrors: [] } }
  let nextAttrs = root.attrs
  let changed = false
  if (op.kind !== 'rename_sheet' && op.sheet.toLowerCase() === sheetName.toLowerCase()) {
    const sqref = extractXmlAttr(root.attrs, 'sqref')
    if (sqref) {
      const shifted = shiftSqrefList(sqref, op)
      if (!shifted.sqref) { return { xml: null, changed: true, refErrors: [] } }
      if (shifted.changed) { nextAttrs = setXmlAttr(nextAttrs, 'sqref', shifted.sqref); changed = true }
    }
  }
  let inner = root.inner ?? ''
  const refErrors: string[] = []
  if (root.inner) {
    const splices: XmlSplice[] = []
    for (const f of findAllElementSpans(root.inner, FORMULA_TAGS)) {
      if (!f.inner) { continue }
      const rawFormula = decodeXmlEntities(f.inner)
      const res = shiftFormulaReferences(rawFormula, sheetName, op, sheetOrder)
      if (res.changed) {
        changed = true
        splices.push({ start: f.openEnd, end: f.closeStart, replacement: escapeOfficeXml(res.formula) })
        if (res.refError) { refErrors.push(`conditionalFormatting (${rawFormula} -> ${res.formula})`) }
      }
    }
    if (splices.length > 0) { inner = applyXmlSplices(root.inner, splices) }
  }
  if (!changed) { return { xml: rawXml, changed: false, refErrors: [] } }
  const xml = root.inner === null ? `<${root.tagName}${nextAttrs}/>` : `<${root.tagName}${nextAttrs}>${inner}</${root.tagName}>`
  return { xml, changed: true, refErrors }
}

/** Shifts `<dataValidations>` sqrefs and `<formula1>`/`<formula2>` expressions. */
export function shiftDataValidationsXml(
  rawXml: string,
  sheetName: string,
  op: RefShiftOp,
  sheetOrder: readonly string[]
): { xml: string | null; changed: boolean; refErrors: string[] } {
  const root = findDirectChildSpans(rawXml)[0]
  if (!root?.inner) { return { xml: rawXml, changed: false, refErrors: [] } }
  const kept: string[] = []
  let changed = false
  const refErrors: string[] = []
  for (const dv of findDirectChildSpans(root.inner, DV_TAGS)) {
    let attrs = dv.attrs
    let dvChanged = false
    if (op.kind !== 'rename_sheet' && op.sheet.toLowerCase() === sheetName.toLowerCase()) {
      const sqref = extractXmlAttr(attrs, 'sqref')
      if (sqref) {
        const s = shiftSqrefList(sqref, op)
        if (!s.sqref) { changed = true; continue }
        if (s.changed) { attrs = setXmlAttr(attrs, 'sqref', s.sqref); dvChanged = true; changed = true }
      }
    }
    let inner = dv.inner
    if (inner) {
      const splices: XmlSplice[] = []
      for (const f of findDirectChildSpans(inner, DV_FORMULA_TAGS)) {
        if (!f.inner) { continue }
        const rawText = decodeXmlEntities(f.inner)
        const hasEq = rawText.startsWith('=')
        const expr = hasEq ? rawText.slice(1) : rawText
        const res = shiftFormulaReferences(expr, sheetName, op, sheetOrder)
        if (res.changed) {
          dvChanged = true
          changed = true
          const rebuilt = hasEq ? `=${res.formula}` : res.formula
          splices.push({ start: f.openEnd, end: f.closeStart, replacement: escapeOfficeXml(rebuilt) })
          if (res.refError) { refErrors.push(`dataValidation (${rawText} -> ${rebuilt})`) }
        }
      }
      if (splices.length > 0) { inner = applyXmlSplices(inner, splices) }
    }
    kept.push(
      !dvChanged
        ? root.inner.slice(dv.start, dv.end)
        : inner === null
          ? `<${dv.tagName}${attrs}/>`
          : `<${dv.tagName}${attrs}>${inner}</${dv.tagName}>`
    )
  }
  if (!changed) { return { xml: rawXml, changed: false, refErrors: [] } }
  if (kept.length === 0) { return { xml: null, changed: true, refErrors } }
  const nextAttrs = setXmlAttr(root.attrs, 'count', String(kept.length))
  return { xml: `<${root.tagName}${nextAttrs}>${kept.join('')}</${root.tagName}>`, changed: true, refErrors }
}

/** Shifts `<hyperlinks>` `ref` attributes (same sheet) and internal `location` attributes (any sheet/rename). */
export function shiftHyperlinksXml(
  rawXml: string,
  sheetName: string,
  op: RefShiftOp,
  sheetOrder: readonly string[]
): { xml: string | null; changed: boolean } {
  const root = findDirectChildSpans(rawXml)[0]
  if (!root?.inner) { return { xml: rawXml, changed: false } }
  const kept: string[] = []
  let changed = false
  for (const hl of findDirectChildSpans(root.inner, HL_TAGS)) {
    let attrs = hl.attrs
    let hlChanged = false
    if (op.kind !== 'rename_sheet' && op.sheet.toLowerCase() === sheetName.toLowerCase()) {
      const ref = extractXmlAttr(attrs, 'ref')
      if (ref) {
        const s = shiftA1Range(ref, op)
        if (!s.ref) { changed = true; continue }
        if (s.changed) { attrs = setXmlAttr(attrs, 'ref', s.ref); hlChanged = true; changed = true }
      }
    }
    const loc = extractXmlAttr(attrs, 'location')
    if (loc) {
      const res = shiftFormulaReferences(loc, sheetName, op, sheetOrder)
      if (res.changed) { attrs = setXmlAttr(attrs, 'location', res.formula); hlChanged = true; changed = true }
    }
    kept.push(
      hlChanged
        ? hl.inner === null
          ? `<${hl.tagName}${attrs}/>`
          : `<${hl.tagName}${attrs}>${hl.inner}</${hl.tagName}>`
        : root.inner.slice(hl.start, hl.end)
    )
  }
  if (!changed) { return { xml: rawXml, changed: false } }
  if (kept.length === 0) { return { xml: null, changed: true } }
  return { xml: `<${root.tagName}${root.attrs}>${kept.join('')}</${root.tagName}>`, changed: true }
}

const TOTAL_LABEL_RE =
  /^(?:(?:grand |sub)?totals?|sum|[\u5408\u603b\u7e3d\u5c0f][\u8ba1\u8a08])(?=$|[\s:\uff1a(\uff08])/i
const SUSPICIOUS_FOOTER_RE =
  /^(?:average|avg|summary|\u5e73\u5747|\u6c47\u603b|\u5f59\u7e3d|\u5907\u6ce8|\u5099\u8a3b|\u8bf4\u660e|\u8aaa\u660e|notes?)(?=$|[\s:\uff1a(\uff08])/i
const UPWARD_AGG_RE = /\b(?:SUM|SUBTOTAL|AGGREGATE|AVERAGE|COUNT|COUNTA|SUMIF|SUMIFS|MIN|MAX)\s*\(/i
const ANY_CELL_REF_RE = /(?<![A-Za-z0-9_])\$?[A-Za-z]{1,3}\$?([1-9]\d{0,6})(?![A-Za-z0-9_(])/g

export type AppendTargetResult =
  | { kind: 'ok'; insertAt: number; expandEndRow: number; copyStyleFromRow: number; beforeTotalRow: boolean }
  | { kind: 'ambiguous'; reason: string }

function classifyRowAsTotal(
  rows: ReadonlyMap<number, EditableRow>,
  merges: readonly string[],
  rowNum: number
): 'total' | 'suspicious' | 'data' {
  const row = rows.get(rowNum)
  if (!row) { return 'data' }
  const populated = [...row.cells.values()].filter((c) => c.kind !== 'blank').sort((a, b) => a.col - b.col)
  if (populated.length === 0) { return 'data' }
  const first = populated[0]!
  const firstText = first.kind === 'text' && typeof first.value === 'string' ? first.value.trim() : ''
  const hasTotalLabel = firstText.length > 0 && TOTAL_LABEL_RE.test(firstText)
  let hasUpwardAgg = false
  let hasOtherUpwardFormula = false
  for (const cell of populated) {
    if (cell.kind !== 'formula' || !cell.formula) { continue }
    const refsAbove = [...cell.formula.matchAll(ANY_CELL_REF_RE)].some((m) => Number(m[1]) < rowNum)
    if (!refsAbove) { continue }
    if (UPWARD_AGG_RE.test(cell.formula)) { hasUpwardAgg = true }
    else { hasOtherUpwardFormula = true }
  }
  if (hasTotalLabel || hasUpwardAgg) { return 'total' }
  const isMergedFooter =
    rowNum > 1 &&
    merges.some((ref) => {
      const b = parseA1Bounds(ref)
      return b !== null && b.top === rowNum && b.bottom === rowNum && b.right > b.left
    })
  if (isMergedFooter || (firstText.length > 0 && SUSPICIOUS_FOOTER_RE.test(firstText)) || hasOtherUpwardFormula) {
    return 'suspicious'
  }
  return 'data'
}

/** Detects unambiguous insertion row for `append_rows` (before a clear total row, or after last data row). */
export function detectSheetAppendTarget(
  sheetName: string,
  rows: ReadonlyMap<number, EditableRow>,
  merges: readonly string[],
  lastRow: number
): AppendTargetResult {
  if (lastRow === 0) {
    return { kind: 'ok', insertAt: 1, expandEndRow: 0, copyStyleFromRow: 0, beforeTotalRow: false }
  }
  const previewRow = (r: number): string => {
    const row = rows.get(r)
    if (!row) { return `row ${r}: (empty)` }
    const vals = [...row.cells.values()]
      .filter((c) => c.kind !== 'blank')
      .sort((a, b) => a.col - b.col)
      .slice(0, 4)
      .map((c) => (c.kind === 'formula' ? `=${c.formula}` : String(c.value ?? '')))
    return `row ${r}: [${vals.join(', ')}]`
  }
  const lastKind = classifyRowAsTotal(rows, merges, lastRow)
  if (lastKind === 'total') {
    if (lastRow <= 1) {
      return { kind: 'ambiguous', reason: `Sheet "${sheetName}" only has a summary row (${previewRow(lastRow)}). Use insert_rows with an explicit row number.` }
    }
    const prevRow = rows.get(lastRow - 1)
    const prevPopulated = prevRow && [...prevRow.cells.values()].some((c) => c.kind !== 'blank')
    if (!prevPopulated || classifyRowAsTotal(rows, merges, lastRow - 1) !== 'data') {
      return { kind: 'ambiguous', reason: `Cannot tell where data ends before summary rows on sheet "${sheetName}" (${previewRow(lastRow - 1)}; ${previewRow(lastRow)}). Use insert_rows with an explicit row number.` }
    }
    return { kind: 'ok', insertAt: lastRow, expandEndRow: lastRow - 1, copyStyleFromRow: lastRow - 1, beforeTotalRow: true }
  }
  if (lastKind === 'suspicious') {
    return { kind: 'ambiguous', reason: `The last row of sheet "${sheetName}" looks like a footer or summary formula (${previewRow(lastRow)}), not plain data. Use insert_rows with an explicit row number.` }
  }
  return { kind: 'ok', insertAt: lastRow + 1, expandEndRow: lastRow, copyStyleFromRow: lastRow, beforeTotalRow: false }
}
