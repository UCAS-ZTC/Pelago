// Worksheet <sheetData> XML parsing (sparse rows, missing r, shared formulas, inlineStr) & serialization.
import {
  decodeXmlEntities,
  extractXmlAttr,
  scanXmlElements,
  stripXmlElements
} from '../pelago-grounding/pelago-ooxml-xml-scan'
import { escapeOfficeXml } from './pelago-office-xml'
import { cellName, columnIndex } from './pelago-xlsx-cells'
import type { EditableSharedStrings } from './pelago-xlsx-edit-strings'
import { expandSharedFormula } from './pelago-xlsx-ref-shift'
import { ExcelError, type ExcelErrorCode } from './pelago-xlsx-values'
import { findDirectChildSpans, removeXmlAttr } from './pelago-xlsx-xml-splice'

const ROW_TAGS = new Set(['row'])
const CELL_TAGS = new Set(['c'])
const T_TAGS = new Set(['t'])
const RPH_TAGS = new Set(['rPh'])
const KNOWN_ERRORS = new Set<string>(['#DIV/0!', '#VALUE!', '#NUM!', '#REF!', '#NAME?', '#N/A', '#NULL!'])
const CELL_REF_RE = /^([A-Za-z]{1,3})(\d{1,7})$/

export type EditableCell = {
  col: number
  styleIdx?: number
  extraAttrs: string
  kind: 'blank' | 'number' | 'text' | 'boolean' | 'error' | 'formula'
  value: number | string | boolean | ExcelError | undefined
  formula?: string
  formulaAttrs?: string
  userFormula?: boolean
  cacheStale?: boolean
  sharedStringIdx?: number
  inlineStrXml?: string
  introducedRefError?: boolean
}

export type EditableRow = {
  rowNum: number
  extraAttrs: string
  cells: Map<number, EditableCell>
}

function cleanExtraAttrs(attrs: string, drop: readonly string[]): string {
  let out = attrs
  for (const name of drop) { out = removeXmlAttr(out, name) }
  return out
}

function decodeInlineStr(isInner: string | null): string {
  if (!isInner) { return '' }
  const clean = stripXmlElements(isInner, RPH_TAGS)
  let out = ''
  scanXmlElements(clean, T_TAGS, (t) => {
    if (t.inner) { out += decodeXmlEntities(t.inner) }
  })
  return out
}

function parseCellInner(
  col: number,
  styleIdx: number | undefined,
  extraAttrs: string,
  type: string,
  inner: string | null,
  rowNum: number,
  sharedStrings: EditableSharedStrings,
  sharedMasters: Map<string, { row: number; col: number; formula: string }>,
  pendingFollowers: { cell: EditableCell; row: number; col: number; si: string }[]
): EditableCell {
  const base: EditableCell = {
    col,
    ...(styleIdx !== undefined ? { styleIdx } : {}),
    extraAttrs,
    kind: 'blank',
    value: undefined
  }
  if (!inner) { return base }
  const kids = findDirectChildSpans(inner)
  const fEl = kids.find((k) => k.localName === 'f')
  const vEl = kids.find((k) => k.localName === 'v')
  const isEl = kids.find((k) => k.localName === 'is')

  if (type === 'inlineStr' && isEl) {
    base.kind = 'text'
    base.value = decodeInlineStr(isEl.inner)
    base.inlineStrXml = inner.slice(isEl.start, isEl.end)
    return base
  }
  let val: number | string | boolean | ExcelError | undefined
  let nonFormulaKind: EditableCell['kind'] = 'blank'
  const rawV = vEl?.inner !== null && vEl?.inner !== undefined ? decodeXmlEntities(vEl.inner) : null
  if (rawV !== null && (rawV.length > 0 || type === 'str')) {
    const trimmed = rawV.trim()
    if (type === 's') {
      const idx = Number.parseInt(trimmed, 10)
      if (Number.isInteger(idx) && idx >= 0) {
        val = sharedStrings.get(idx)
        base.sharedStringIdx = idx
        nonFormulaKind = 'text'
      }
    } else if (type === 'b') {
      val = trimmed === '1' || trimmed.toLowerCase() === 'true'
      nonFormulaKind = 'boolean'
    } else if (type === 'e') {
      const code: ExcelErrorCode = KNOWN_ERRORS.has(trimmed) ? (trimmed as ExcelErrorCode) : '#VALUE!'
      val = new ExcelError(code)
      nonFormulaKind = 'error'
    } else if (type === 'str') {
      val = rawV
      nonFormulaKind = 'text'
    } else {
      const num = Number(trimmed)
      if (trimmed.length > 0 && Number.isFinite(num)) {
        val = num
        nonFormulaKind = 'number'
      } else if (trimmed.length > 0) {
        val = rawV
        nonFormulaKind = 'text'
      }
    }
  }
  if (fEl) {
    base.kind = 'formula'
    base.value = val
    const fType = extractXmlAttr(fEl.attrs, 't') ?? ''
    const si = extractXmlAttr(fEl.attrs, 'si') ?? ''
    const expr = fEl.inner ? decodeXmlEntities(fEl.inner) : ''
    if (fType === 'shared' && si) {
      if (expr) {
        sharedMasters.set(si, { row: rowNum, col, formula: expr })
        base.formula = expr
      } else {
        base.formula = ''
        pendingFollowers.push({ cell: base, row: rowNum, col, si })
      }
    } else {
      base.formula = expr
      if (fEl.attrs.trim()) { base.formulaAttrs = fEl.attrs }
    }
    return base
  }
  base.kind = nonFormulaKind
  base.value = val
  return base
}

/** Parses `<sheetData>` rows/cells, resolving missing `r` attributes and expanding shared formulas. */
export function parseSheetDataXml(
  sheetDataInner: string,
  sharedStrings: EditableSharedStrings
): Map<number, EditableRow> {
  const rows = new Map<number, EditableRow>()
  const sharedMasters = new Map<string, { row: number; col: number; formula: string }>()
  const pendingFollowers: { cell: EditableCell; row: number; col: number; si: string }[] = []
  let expectedRow = 1
  for (const rowEl of findDirectChildSpans(sheetDataInner, ROW_TAGS)) {
    const rAttr = extractXmlAttr(rowEl.attrs, 'r')
    const parsedR = rAttr ? Number.parseInt(rAttr, 10) : Number.NaN
    const rowNum = Number.isInteger(parsedR) && parsedR >= 1 ? parsedR : expectedRow
    expectedRow = rowNum + 1
    const extraAttrs = cleanExtraAttrs(rowEl.attrs, ['r'])
    const cells = new Map<number, EditableCell>()
    if (rowEl.inner) {
      let expectedCol = 0
      for (const cEl of findDirectChildSpans(rowEl.inner, CELL_TAGS)) {
        const ref = extractXmlAttr(cEl.attrs, 'r')
        const refMatch = ref ? CELL_REF_RE.exec(ref.trim()) : null
        const col = refMatch ? columnIndex(refMatch[1]!) : expectedCol
        expectedCol = col + 1
        const sRaw = extractXmlAttr(cEl.attrs, 's')
        const sNum = sRaw ? Number.parseInt(sRaw, 10) : Number.NaN
        const styleIdx = Number.isInteger(sNum) && sNum >= 0 ? sNum : undefined
        const type = extractXmlAttr(cEl.attrs, 't') ?? ''
        const cExtra = cleanExtraAttrs(cEl.attrs, ['r', 's', 't'])
        cells.set(
          col,
          parseCellInner(col, styleIdx, cExtra, type, cEl.inner, rowNum, sharedStrings, sharedMasters, pendingFollowers)
        )
      }
    }
    rows.set(rowNum, { rowNum, extraAttrs, cells })
  }
  for (const f of pendingFollowers) {
    const master = sharedMasters.get(f.si)
    if (master) {
      f.cell.formula = expandSharedFormula(master.formula, f.row - master.row, f.col - master.col)
    }
  }
  return rows
}

function serializeCellXml(rowNum: number, cell: EditableCell, sharedStrings: EditableSharedStrings): string {
  if (cell.kind === 'blank' && cell.styleIdx === undefined && !cell.extraAttrs.trim()) { return '' }
  const ref = cellName(rowNum - 1, cell.col)
  const attrs = ` r="${ref}"${cell.styleIdx !== undefined ? ` s="${cell.styleIdx}"` : ''}${cell.extraAttrs}`
  if (cell.kind === 'blank') { return `<c${attrs}/>` }
  if (cell.kind === 'formula') {
    const fTag = `<f${cell.formulaAttrs ?? ''}>${escapeOfficeXml(cell.formula ?? '')}</f>`
    if (cell.value === undefined) { return `<c${attrs}>${fTag}</c>` }
    if (cell.value instanceof ExcelError) { return `<c${attrs} t="e">${fTag}<v>${cell.value.code}</v></c>` }
    if (typeof cell.value === 'boolean') { return `<c${attrs} t="b">${fTag}<v>${cell.value ? 1 : 0}</v></c>` }
    if (typeof cell.value === 'string') { return `<c${attrs} t="str">${fTag}<v>${escapeOfficeXml(cell.value)}</v></c>` }
    return `<c${attrs}>${fTag}<v>${cell.value}</v></c>`
  }
  if (cell.kind === 'text') {
    if (cell.inlineStrXml !== undefined) { return `<c${attrs} t="inlineStr">${cell.inlineStrXml}</c>` }
    const idx = cell.sharedStringIdx ?? sharedStrings.add(String(cell.value ?? ''))
    cell.sharedStringIdx = idx
    return `<c${attrs} t="s"><v>${idx}</v></c>`
  }
  if (cell.kind === 'boolean') { return `<c${attrs} t="b"><v>${cell.value ? 1 : 0}</v></c>` }
  if (cell.kind === 'error') {
    const code = cell.value instanceof ExcelError ? cell.value.code : '#VALUE!'
    return `<c${attrs} t="e"><v>${code}</v></c>`
  }
  return `<c${attrs}><v>${cell.value}</v></c>`
}

/** Serializes sorted `<row>` / `<c>` elements back to `<sheetData>...</sheetData>`. */
export function serializeSheetDataXml(
  rows: ReadonlyMap<number, EditableRow>,
  sharedStrings: EditableSharedStrings
): string {
  const sortedRows = [...rows.values()].sort((a, b) => a.rowNum - b.rowNum)
  const parts: string[] = []
  for (const row of sortedRows) {
    const sortedCells = [...row.cells.values()].sort((a, b) => a.col - b.col)
    const body = sortedCells.map((c) => serializeCellXml(row.rowNum, c, sharedStrings)).join('')
    if (!body && !row.extraAttrs.trim()) { continue }
    parts.push(
      body ? `<row r="${row.rowNum}"${row.extraAttrs}>${body}</row>` : `<row r="${row.rowNum}"${row.extraAttrs}/>`
    )
  }
  return parts.length > 0 ? `<sheetData>${parts.join('')}</sheetData>` : '<sheetData/>'
}
