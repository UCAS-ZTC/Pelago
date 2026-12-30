// Post-edit formula recalculation, stale-cache stripping, circularity checks & formula ref warnings.
import {
  inspectFormulaReferences,
  type XlsxRefInspectSheet
} from '../pelago-grounding/pelago-xlsx-formula-refs'
import { OfficeInputError } from './pelago-office-xml'
import { cellName, columnLetters, type CellInput, type SheetInput } from './pelago-xlsx-cells'
import type { EditableCell, EditableSheet } from './pelago-xlsx-edit-sheet'
import { calculateWorkbook } from './pelago-xlsx-formula-eval'
import { parseFormula, type FormulaNode } from './pelago-xlsx-formula-parser'
import type { FormulaRange } from './pelago-xlsx-formula-tokens'
import { shownSheetValue } from './pelago-xlsx-sheet-writer'
import { ExcelError } from './pelago-xlsx-values'
import type { XlsxFormulaRefWarning, XlsxFormulaReport } from './pelago-xlsx-writer'

const DATE_1904_SENSITIVE_FUNCS = new Set([
  'DATE', 'YEAR', 'MONTH', 'DAY', 'WEEKDAY', 'WEEKNUM', 'EOMONTH', 'EDATE',
  'DATEDIF', 'NETWORKDAYS', 'WORKDAY', 'TODAY', 'NOW'
])
const VOLATILE_OR_DYNAMIC_RE = /\b(?:INDIRECT|OFFSET|NOW|TODAY|RAND|RANDBETWEEN)\s*\(/i
const SHEET_REF_PREFIX_RE = /(?:'((?:[^']|'')+)'|([\p{L}_][\p{L}\p{N}_.]*))!/gu

export type RecalcResult = {
  formulas: XlsxFormulaReport[]
  textNumbers: { sheet: string; cell: string }[]
  formulaRefWarnings: XlsxFormulaRefWarning[]
  needsFullCalcOnLoad: boolean
  modifiedSheetNames: Set<string>
}

function collectAstRanges(node: FormulaNode, out: FormulaRange[]): void {
  if (node.kind === 'range') { out.push(node); return }
  if (node.kind === 'negate' || node.kind === 'plus' || node.kind === 'percent') {
    collectAstRanges(node.operand, out)
  } else if (node.kind === 'binary') {
    collectAstRanges(node.left, out)
    collectAstRanges(node.right, out)
  } else if (node.kind === 'call') {
    for (const a of node.args) { collectAstRanges(a, out) }
  }
}

function astUses1904SensitiveDate(node: FormulaNode): boolean {
  if (node.kind === 'call') {
    if (DATE_1904_SENSITIVE_FUNCS.has(node.name)) { return true }
    return node.args.some(astUses1904SensitiveDate)
  }
  if (node.kind === 'binary') { return astUses1904SensitiveDate(node.left) || astUses1904SensitiveDate(node.right) }
  if (node.kind === 'negate' || node.kind === 'plus' || node.kind === 'percent') {
    return astUses1904SensitiveDate(node.operand)
  }
  return false
}

function checkUserFormulaCircularity(
  sheets: readonly EditableSheet[],
  sheetNames: readonly string[],
  startSheet: number,
  startRow0: number,
  startCol0: number
): void {
  const startKey = `${startSheet}:${startRow0}:${startCol0}`
  const visited = new Set<string>()
  const stack: { s: number; r: number; c: number }[] = [{ s: startSheet, r: startRow0, c: startCol0 }]
  let steps = 0
  while (stack.length > 0 && steps < 10_000) {
    const cur = stack.pop()!
    const key = `${cur.s}:${cur.r}:${cur.c}`
    if (visited.has(key)) { continue }
    visited.add(key)
    const cell = sheets[cur.s]?.getCell(cur.r + 1, cur.c)
    if (!cell || cell.kind !== 'formula' || !cell.formula) { continue }
    let parsed: { node: FormulaNode }
    try {
      parsed = parseFormula(`=${cell.formula}`, { sheet: cur.s, sheetNames, cell: cellName(cur.r, cur.c) })
    } catch {
      continue
    }
    const ranges: FormulaRange[] = []
    collectAstRanges(parsed.node, ranges)
    for (const range of ranges) {
      const target = sheets[range.sheet]
      if (!target) { continue }
      const bottom = Math.min(range.bottom, Math.max(0, target.maxRowNum() - 1))
      const right = Math.min(range.right, Math.max(0, target.maxColCount() - 1))
      for (let r = range.top; r <= bottom && steps < 10_000; r += 1) {
        for (let c = range.left; c <= right && steps < 10_000; c += 1) {
          steps += 1
          const nextKey = `${range.sheet}:${r}:${c}`
          if (nextKey === startKey) {
            throw new OfficeInputError(
              `Formula in sheet "${sheetNames[startSheet]}" cell ${cellName(startRow0, startCol0)} (=${sheets[startSheet]!.getCell(startRow0 + 1, startCol0)?.formula?.slice(0, 80) ?? ''}) refers to itself. Leave its own cell out of the range.`
            )
          }
          if (!visited.has(nextKey) && target.getCell(r + 1, c)?.kind === 'formula') {
            stack.push({ s: range.sheet, r, c })
          }
        }
      }
    }
  }
}

function sameCellValue(a: EditableCell['value'], b: EditableCell['value']): boolean {
  if (a === b) { return true }
  if (a instanceof ExcelError && b instanceof ExcelError) { return a.code === b.code }
  return false
}

function buildAffectedSheetSet(sheets: readonly EditableSheet[]): Set<string> {
  const affected = new Set<string>()
  for (const s of sheets) {
    if (s.dirty) { affected.add(s.name.toLowerCase()) }
  }
  let grew = true
  while (grew) {
    grew = false
    for (const s of sheets) {
      const sLow = s.name.toLowerCase()
      if (affected.has(sLow)) { continue }
      let dependsOnAffected = false
      for (const row of s.rows.values()) {
        for (const cell of row.cells.values()) {
          if (cell.kind !== 'formula' || !cell.formula) { continue }
          if (VOLATILE_OR_DYNAMIC_RE.test(cell.formula)) { dependsOnAffected = true; break }
          for (const m of cell.formula.matchAll(SHEET_REF_PREFIX_RE)) {
            const refSheet = (m[1]?.replaceAll("''", "'") ?? m[2]!).toLowerCase()
            if (affected.has(refSheet)) { dependsOnAffected = true; break }
          }
          if (dependsOnAffected) { break }
        }
        if (dependsOnAffected) { break }
      }
      if (dependsOnAffected) { affected.add(sLow); grew = true }
    }
  }
  return affected
}

function toCellInput(cell: EditableCell): CellInput {
  if (cell.kind === 'formula') { return { kind: 'formula', source: `=${cell.formula ?? ''}` } }
  if (cell.kind === 'number' && typeof cell.value === 'number') { return { kind: 'number', value: cell.value } }
  if (cell.kind === 'boolean' && typeof cell.value === 'boolean') { return { kind: 'boolean', value: cell.value } }
  if (cell.kind === 'text' && typeof cell.value === 'string') { return { kind: 'text', value: cell.value } }
  if (cell.kind === 'error' && cell.value instanceof ExcelError) { return { kind: 'formula', source: `=${cell.value.code}` } }
  return { kind: 'blank' }
}

/** Recalculates all formulas, strips stale caches when unevaluable, and returns reports/warnings. */
export function recalculateEditedWorkbook(
  sheets: readonly EditableSheet[],
  date1904: boolean
): RecalcResult {
  const sheetNames = sheets.map((s) => s.name)
  const affectedSheets = buildAffectedSheetSet(sheets)

  const sheetInputs: SheetInput[] = sheets.map((sheet) => {
    const rows: CellInput[][] = []
    let maxCol = 0
    for (const [rowNum, row] of sheet.rows) {
      const r0 = rowNum - 1
      const arr: CellInput[] = []
      for (const [col, cell] of row.cells) {
        arr[col] = toCellInput(cell)
        if (col + 1 > maxCol) { maxCol = col + 1 }
      }
      rows[r0] = arr
    }
    return { name: sheet.name, header: false, rows, columnCount: maxCol, formats: new Map() }
  })

  const calculated = calculateWorkbook(sheetInputs, { tolerateErrors: true })
  let needsFullCalcOnLoad = false
  const formulas: XlsxFormulaReport[] = []

  for (let sIdx = 0; sIdx < sheets.length; sIdx += 1) {
    const sheet = sheets[sIdx]!
    const sheetAffected = affectedSheets.has(sheet.name.toLowerCase())
    const sortedRows = [...sheet.rows.values()].sort((a, b) => a.rowNum - b.rowNum)
    for (const row of sortedRows) {
      const sortedCells = [...row.cells.values()].sort((a, b) => a.col - b.col)
      const rowLabelCell = sortedCells.find((c) => c.kind === 'text' && typeof c.value === 'string' && c.value.trim())
      const label = rowLabelCell && typeof rowLabelCell.value === 'string' ? rowLabelCell.value.trim().slice(0, 40) : ''
      for (const cell of sortedCells) {
        if (cell.kind !== 'formula' || !cell.formula) { continue }
        const r0 = row.rowNum - 1
        const evalEntry = calculated.cells.get(`${sIdx}:${r0}:${cell.col}`)
        let nextVal = evalEntry?.value
        if (date1904 && nextVal !== undefined) {
          try {
            const p = parseFormula(`=${cell.formula}`, { sheet: sIdx, sheetNames, cell: cellName(r0, cell.col) })
            if (astUses1904SensitiveDate(p.node)) { nextVal = undefined }
          } catch {
            nextVal = undefined
          }
        }
        if (cell.userFormula && nextVal === undefined) {
          checkUserFormulaCircularity(sheets, sheetNames, sIdx, r0, cell.col)
        }
        const mustUpdate = sheetAffected || cell.userFormula === true || cell.cacheStale === true
        if (nextVal !== undefined) {
          if (!sameCellValue(cell.value, nextVal)) {
            cell.value = nextVal
            sheet.dirty = true
          }
        } else if (mustUpdate) {
          if (cell.value !== undefined) {
            cell.value = undefined
            sheet.dirty = true
          }
          needsFullCalcOnLoad = true
        }
        if (mustUpdate) {
          formulas.push({
            sheet: sheet.name,
            cell: `${columnLetters(cell.col)}${row.rowNum}`,
            label,
            formula: `=${cell.formula}`,
            value: cell.value === undefined ? undefined : shownSheetValue(cell.value),
            isError: cell.value instanceof ExcelError
          })
        }
      }
    }
  }

  const inspectSheets: XlsxRefInspectSheet[] = sheets.map((sheet) => {
    const headerRow = sheet.detectHeaderRow()
    return {
      name: sheet.name,
      rowCount: sheet.maxRowNum(),
      colCount: sheet.maxColCount(),
      hasHeader: headerRow >= 1,
      firstDataRow: headerRow,
      getCell: (r0, c0) => {
        const c = sheet.getCell(r0 + 1, c0)
        if (!c || c.kind === 'blank') { return null }
        const disp = c.value === undefined ? '' : shownSheetValue(c.value)
        return { kind: c.kind, displayText: disp, isTextValue: typeof c.value === 'string' }
      },
      getRowLabel: (r0) => {
        const row = sheet.rows.get(r0 + 1)
        if (!row) { return '' }
        for (const c of [...row.cells.values()].sort((a, b) => a.col - b.col)) {
          if (c.kind === 'text' && typeof c.value === 'string' && c.value.trim()) {
            return c.value.trim().slice(0, 40)
          }
        }
        return ''
      }
    }
  })

  const formulaRefWarnings: XlsxFormulaRefWarning[] = []
  for (let sIdx = 0; sIdx < sheets.length; sIdx += 1) {
    const sheet = sheets[sIdx]!
    if (!sheet.dirty) { continue }
    for (const [rowNum, row] of sheet.rows) {
      for (const cell of row.cells.values()) {
        if (cell.kind !== 'formula' || !cell.formula || !cell.userFormula) { continue }
        const refs = inspectFormulaReferences({
          sheets: inspectSheets,
          sheetIndex: sIdx,
          row: rowNum - 1,
          col: cell.col,
          formulaText: cell.formula,
          mode: 'write',
          maxItems: 4
        })
        if (refs.length > 0) {
          formulaRefWarnings.push({
            sheet: sheet.name,
            cell: `${columnLetters(cell.col)}${rowNum}`,
            formula: `=${cell.formula}`,
            refs
          })
        }
      }
    }
  }

  const modifiedSheetNames = new Set(sheets.filter((s) => s.dirty).map((s) => s.name.toLowerCase()))
  return {
    formulas,
    textNumbers: calculated.textNumbers.filter((t) => modifiedSheetNames.has(t.sheet.toLowerCase())),
    formulaRefWarnings,
    needsFullCalcOnLoad,
    modifiedSheetNames
  }
}
