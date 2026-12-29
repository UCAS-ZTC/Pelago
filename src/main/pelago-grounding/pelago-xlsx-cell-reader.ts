// Parses one XLSX worksheet XML into typed cells, shared formulas, merged display cells, and column formats.
import { ExcelError, type CellValue, type ExcelErrorCode } from '../pelago-office-files/pelago-xlsx-values'
import { cleanInlineCell } from './pelago-ooxml-source-parser'
import {
  decodeXmlEntities,
  extractXmlAttr,
  scanXmlElements,
  stripXmlElements
} from './pelago-ooxml-xml-scan'
import { formatExcelSerialDate, type ExcelWorkbookDateStyles } from './pelago-xlsx-dates'
import {
  describeExcelColumnFormat,
  formatExcelStyledNumber,
  parseWorksheetMergeCells,
  type ExcelNumberFormatStyle
} from './pelago-xlsx-number-formats'
import { shiftSharedFormula, type ParsedXlsxRawCell } from './pelago-xlsx-read-eval'

export const MAX_XLSX_ROWS_PER_SHEET = 2_000
export const MAX_XLSX_COLS = 64
const MAX_XLSX_SCAN_ROWS = 50_000
const MAX_XLSX_CELLS_PER_ROW = 512

const T_TAGS = new Set(['t'])
const RPH_TAGS = new Set(['rPh'])
const ROW_TAGS = new Set(['row'])
const CELL_TAGS = new Set(['c'])
const VAL_TAGS = new Set(['v'])
const FORMULA_TAGS = new Set(['f'])
const KNOWN_ERRORS = new Set<string>(['#DIV/0!', '#VALUE!', '#NUM!', '#REF!', '#NAME?', '#N/A', '#NULL!'])

export type ParsedWorksheetCell = ParsedXlsxRawCell & {
  styleIdx?: number
  /** Formatted display string for non-formula cells or cached/evaluated formula values (without `(=...)`). */
  displayText: string
  /** Set on merge followers so display text stays live if the anchor formula is evaluated later. */
  mergedFrom?: ParsedWorksheetCell
}

export type ParsedWorksheetRow = {
  excelRowNum: number
  /** Column index -> cell for every populated/merged cell in this row. */
  cells: Map<number, ParsedWorksheetCell>
}

export type ParsedWorksheet = {
  name: string
  safeName: string
  rows: ParsedWorksheetRow[]
  /** 0-based `${row0}:${col0}` -> raw (non-merged-follower) cell for formula evaluation & ref checks. */
  rawCells: Map<string, ParsedWorksheetCell>
  rowLabels: Map<number, string>
  maxRowCount: number
  maxCol: number
  hasUncachedFormula: boolean
  truncatedRows: boolean
}

function colLettersToZeroIndex(ref: string): number {
  let idx = 0
  let len = 0
  for (let i = 0; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i)
    const upper = code >= 97 && code <= 122 ? code - 32 : code
    if (upper < 65 || upper > 90) { break }
    idx = idx * 26 + (upper - 64)
    len += 1
  }
  return len === 0 ? -1 : idx - 1
}

export function formatXlsxTypedValue(
  value: CellValue | undefined,
  styleIdx: number | undefined,
  dateStyles: ExcelWorkbookDateStyles,
  numberFormats: ReadonlyMap<number, ExcelNumberFormatStyle>
): string {
  if (value === undefined || value === null) { return '' }
  if (value instanceof ExcelError) { return value.code }
  if (typeof value === 'boolean') { return value ? 'TRUE' : 'FALSE' }
  if (typeof value === 'string') { return cleanInlineCell(value) }
  if (styleIdx !== undefined) {
    const dateKind = dateStyles.styleDateKinds.get(styleIdx)
    if (dateKind) {
      const formatted = formatExcelSerialDate(value, dateKind, dateStyles.date1904)
      if (formatted) { return formatted }
    }
    const numFmt = numberFormats.get(styleIdx)
    if (numFmt) {
      const formatted = formatExcelStyledNumber(value, numFmt)
      if (formatted) { return formatted }
    }
  }
  return String(value)
}

function parseXmlCell(
  cellAttrs: string,
  cellBody: string | null,
  row0: number,
  col0: number,
  sharedStrings: readonly string[],
  dateStyles: ExcelWorkbookDateStyles,
  numberFormats: ReadonlyMap<number, ExcelNumberFormatStyle>,
  sharedFormulas: Map<string, { masterRow: number; masterCol: number; text: string }>
): ParsedWorksheetCell | null {
  if (!cellBody) { return null }
  const type = extractXmlAttr(cellAttrs, 't') ?? ''
  const styleRaw = extractXmlAttr(cellAttrs, 's')
  const parsedStyle = styleRaw ? Number.parseInt(styleRaw, 10) : Number.NaN
  const styleIdx = Number.isInteger(parsedStyle) ? parsedStyle : undefined

  if (type === 'inlineStr') {
    let out = ''
    scanXmlElements(stripXmlElements(cellBody, RPH_TAGS), T_TAGS, (t) => {
      if (t.inner) { out += decodeXmlEntities(t.inner) }
    })
    const clean = cleanInlineCell(out)
    return clean ? { kind: 'text', value: clean, styleIdx, displayText: clean } : null
  }

  let hasFormula = false
  let formulaExpr = ''
  scanXmlElements(cellBody, FORMULA_TAGS, (f) => {
    hasFormula = true
    const fType = extractXmlAttr(f.attrs, 't') ?? ''
    const si = extractXmlAttr(f.attrs, 'si') ?? ''
    const rawExpr = f.inner ? cleanInlineCell(decodeXmlEntities(f.inner)) : ''
    if (fType === 'shared' && si) {
      if (rawExpr) {
        sharedFormulas.set(si, { masterRow: row0, masterCol: col0, text: rawExpr })
        formulaExpr = rawExpr
      } else {
        const master = sharedFormulas.get(si)
        formulaExpr = master ? shiftSharedFormula(master.text, row0 - master.masterRow, col0 - master.masterCol) : ''
      }
    } else {
      formulaExpr = rawExpr
    }
    return false
  })

  let rawVal: string | null = null
  scanXmlElements(cellBody, VAL_TAGS, (v) => {
    rawVal = v.inner ? decodeXmlEntities(v.inner) : ''
    return false
  })
  const trimmed = rawVal === null ? '' : (rawVal as string).trim()

  if (!hasFormula && trimmed.length === 0) {
    return null
  }

  let typed: CellValue | undefined
  let nonFormulaKind: ParsedWorksheetCell['kind'] = 'text'
  if (trimmed.length === 0) {
    typed = undefined
  } else if (type === 's') {
    const idx = Number.parseInt(trimmed, 10)
    const str = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? cleanInlineCell(sharedStrings[idx]!) : ''
    if (!hasFormula && !str) { return null }
    typed = str
    nonFormulaKind = 'text'
  } else if (type === 'b') {
    typed = trimmed === '1' || trimmed.toLowerCase() === 'true'
    nonFormulaKind = 'boolean'
  } else if (type === 'e') {
    const code: ExcelErrorCode = KNOWN_ERRORS.has(trimmed) ? (trimmed as ExcelErrorCode) : '#VALUE!'
    typed = new ExcelError(code)
    nonFormulaKind = 'error'
  } else if (type === 'str') {
    typed = cleanInlineCell(rawVal!)
    nonFormulaKind = 'text'
  } else {
    const num = Number(trimmed)
    if (Number.isFinite(num)) {
      typed = num
      nonFormulaKind = 'number'
    } else {
      typed = cleanInlineCell(rawVal!)
      nonFormulaKind = 'text'
    }
  }

  if (hasFormula) {
    const displayText = typed !== undefined ? formatXlsxTypedValue(typed, styleIdx, dateStyles, numberFormats) : ''
    return { kind: 'formula', value: typed, formula: formulaExpr, styleIdx, displayText }
  }
  const displayText = formatXlsxTypedValue(typed, styleIdx, dateStyles, numberFormats)
  return displayText ? { kind: nonFormulaKind, value: typed, styleIdx, displayText } : null
}

/** Parses one worksheet XML into structured rows, raw cell map, row labels, and merge propagations. */
export function parseWorksheetXml(args: {
  name: string
  xml: string
  sharedStrings: readonly string[]
  dateStyles: ExcelWorkbookDateStyles
  numberFormats: ReadonlyMap<number, ExcelNumberFormatStyle>
}): ParsedWorksheet {
  const { name, xml, sharedStrings, dateStyles, numberFormats } = args
  const safeName = name.replace(/===/g, '').trim() || 'Sheet'
  const merges = parseWorksheetMergeCells(xml, MAX_XLSX_SCAN_ROWS, MAX_XLSX_COLS)
  const mergedAnchors = new Map<string, ParsedWorksheetCell>()
  const sharedFormulas = new Map<string, { masterRow: number; masterCol: number; text: string }>()
  const rows: ParsedWorksheetRow[] = []
  const rawCells = new Map<string, ParsedWorksheetCell>()
  const rowLabels = new Map<number, string>()
  let expectedRowNum = 1
  let maxRowCount = 0
  let maxCol = 0
  let hasUncachedFormula = false
  let truncatedRows = false
  let scannedXmlRows = 0

  scanXmlElements(xml, ROW_TAGS, (row) => {
    scannedXmlRows += 1
    if (scannedXmlRows > MAX_XLSX_SCAN_ROWS || rows.length >= MAX_XLSX_ROWS_PER_SHEET) {
      truncatedRows = true
      return false
    }
    const rawRowAttr = extractXmlAttr(row.attrs, 'r')
    const parsedRowNum = rawRowAttr ? Number.parseInt(rawRowAttr, 10) : Number.NaN
    const excelRowNum =
      Number.isInteger(parsedRowNum) && parsedRowNum >= expectedRowNum ? parsedRowNum : expectedRowNum
    expectedRowNum = excelRowNum + 1
    const row0 = excelRowNum - 1
    const rowCells = new Map<number, ParsedWorksheetCell>()

    if (row.inner) {
      let fallbackCol = 0
      scanXmlElements(row.inner, CELL_TAGS, (cell) => {
        const ref = extractXmlAttr(cell.attrs, 'r')
        const colIdx = ref ? colLettersToZeroIndex(ref) : fallbackCol
        fallbackCol = colIdx >= 0 ? colIdx + 1 : fallbackCol + 1
        if (colIdx < 0 || colIdx >= MAX_XLSX_COLS) { return true }
        const parsed = parseXmlCell(
          cell.attrs, cell.inner, row0, colIdx,
          sharedStrings, dateStyles, numberFormats, sharedFormulas
        )
        if (parsed) {
          rowCells.set(colIdx, parsed)
          rawCells.set(`${row0}:${colIdx}`, parsed)
          if (parsed.kind === 'formula' && parsed.value === undefined) { hasUncachedFormula = true }
          if (parsed.kind === 'text' && !rowLabels.has(row0) && parsed.displayText) {
            rowLabels.set(row0, parsed.displayText.slice(0, 40))
          }
          const anchorKey = `${excelRowNum}:${colIdx}`
          if (merges.anchorKeys.has(anchorKey)) { mergedAnchors.set(anchorKey, parsed) }
        }
        return true
      }, MAX_XLSX_CELLS_PER_ROW)
    }

    const followers = merges.followersByRow.get(excelRowNum)
    if (followers) {
      for (const { col, anchorKey } of followers) {
        const anchor = mergedAnchors.get(anchorKey)
        if (anchor && !rowCells.has(col)) {
          rowCells.set(col, {
            kind: anchor.kind,
            value: anchor.value,
            styleIdx: anchor.styleIdx,
            displayText: anchor.displayText,
            mergedFrom: anchor
          })
        }
      }
    }

    if (rowCells.size > 0) {
      rows.push({ excelRowNum, cells: rowCells })
      maxRowCount = Math.max(maxRowCount, excelRowNum)
      for (const c of rowCells.keys()) { maxCol = Math.max(maxCol, c + 1) }
    }
    return true
  })

  return { name, safeName, rows, rawCells, rowLabels, maxRowCount, maxCol, hasUncachedFormula, truncatedRows }
}

/** Detects each column's dominant explicit numeric/date format across data rows. */
export function detectSheetColumnFormats(args: {
  sheet: ParsedWorksheet
  skipFirstRow: boolean
  dateStyles: ExcelWorkbookDateStyles
  numberFormats: ReadonlyMap<number, ExcelNumberFormatStyle>
}): (string | null)[] {
  const { sheet, skipFirstRow, dateStyles, numberFormats } = args
  const counts: Map<string, number>[] = Array.from({ length: sheet.maxCol }, () => new Map())
  const startIdx = skipFirstRow ? 1 : 0
  for (let i = startIdx; i < sheet.rows.length; i += 1) {
    for (const [col, cell] of sheet.rows[i]!.cells) {
      if (cell.mergedFrom || cell.styleIdx === undefined) { continue }
      if (cell.kind !== 'number' && cell.kind !== 'formula') { continue }
      const label = describeExcelColumnFormat(
        numberFormats.get(cell.styleIdx),
        dateStyles.styleDateKinds.get(cell.styleIdx)
      )
      if (label && counts[col]) {
        counts[col]!.set(label, (counts[col]!.get(label) ?? 0) + 1)
      }
    }
  }
  return counts.map((map) => {
    if (map.size === 0) { return null }
    let total = 0
    let best: string | null = null
    let bestCount = 0
    for (const [label, n] of map) {
      total += n
      if (n > bestCount) { best = label; bestCount = n }
    }
    if (map.size === 1 || bestCount / total >= 0.75) { return best }
    if (map.size === 2) { return [...map.keys()].join(' / ') }
    return 'mixed'
  })
}
