// Shared-formula A1 reference shifter & thin read-side adapter over pelago-xlsx-formula-eval.
import { columnIndex, columnLetters, type CellInput, type SheetInput } from '../pelago-office-files/pelago-xlsx-cells'
import { calculateWorkbook } from '../pelago-office-files/pelago-xlsx-formula-eval'
import { LAST_ROW, type FormulaRange } from '../pelago-office-files/pelago-xlsx-formula-tokens'
import { ExcelError, type CellValue } from '../pelago-office-files/pelago-xlsx-values'

const CELL_REF_SHIFT_RE = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![A-Za-z0-9_(])/y
const FALLBACK_REF_RE =
  /(?:(?:'((?:[^']|'')+)'|([\p{L}_][\p{L}\p{N}_.]*))!)?\$?([A-Za-z]{1,3})\$?(\d{1,7})(?::\$?([A-Za-z]{1,3})\$?(\d{1,7}))?(?![A-Za-z0-9_(])/uy

export type ParsedXlsxRawCell = {
  kind: 'blank' | 'number' | 'text' | 'boolean' | 'error' | 'formula'
  /** Cached typed value (or literal value); `undefined` when a formula cell has no cached `<v>`. */
  value: CellValue | undefined
  /** Formula expression without leading `=`. */
  formula?: string
}

export type ParsedXlsxEvalSheet = {
  name: string
  rowCount: number
  colCount: number
  /** Keyed by `${row0}:${col0}` (0-based row and column). */
  cells: ReadonlyMap<string, ParsedXlsxRawCell>
}

export type EvaluatedFormulaValue = Exclude<CellValue, null> | undefined

/** Expands an Excel shared follower formula by shifting unanchored A1 references by `(deltaRow, deltaCol)`. */
export function shiftSharedFormula(masterFormula: string, deltaRow: number, deltaCol: number): string {
  if (deltaRow === 0 && deltaCol === 0) {
    return masterFormula
  }
  let out = ''
  let i = 0
  const len = masterFormula.length
  while (i < len) {
    const ch = masterFormula[i]!
    if (ch === '"' || ch === "'") {
      out += ch
      i += 1
      while (i < len) {
        const next = masterFormula[i]!
        out += next
        i += 1
        if (next === ch) {
          if (i < len && masterFormula[i] === ch) { out += ch; i += 1; continue }
          break
        }
      }
      continue
    }
    const prev = i > 0 ? masterFormula[i - 1]! : ''
    if (!/[A-Za-z0-9_]/.test(prev)) {
      CELL_REF_SHIFT_RE.lastIndex = i
      const m = CELL_REF_SHIFT_RE.exec(masterFormula)
      if (m) {
        const colAnchor = m[1]!
        const rowAnchor = m[3]!
        const baseCol = columnIndex(m[2]!)
        const rowNum = Number.parseInt(m[4]!, 10)
        if (baseCol >= 0 && baseCol <= 16_383 && rowNum >= 1 && rowNum <= 1_048_576) {
          const nextCol = colAnchor ? baseCol : Math.max(0, Math.min(16_383, baseCol + deltaCol))
          const nextRow = rowAnchor ? rowNum : Math.max(1, Math.min(1_048_576, rowNum + deltaRow))
          out += `${colAnchor}${columnLetters(nextCol)}${rowAnchor}${nextRow}`
          i += m[0].length
          continue
        }
      }
    }
    out += ch
    i += 1
  }
  return out
}

/** Extracts A1 cell/range references directly from raw formula text when the strict formula parser declines a function. */
export function collectFallbackFormulaRanges(
  formulaText: string,
  sheetIndex: number,
  sheetNames: readonly string[]
): FormulaRange[] {
  const out: FormulaRange[] = []
  let i = 0
  const len = formulaText.length
  while (i < len) {
    if (formulaText[i] === '"') {
      i += 1
      while (i < len) {
        if (formulaText[i] === '"') {
          i += 1
          if (formulaText[i] === '"') { i += 1; continue }
          break
        }
        i += 1
      }
      continue
    }
    const prev = i > 0 ? formulaText[i - 1]! : ''
    if (!/[A-Za-z0-9_]/.test(prev)) {
      FALLBACK_REF_RE.lastIndex = i
      const m = FALLBACK_REF_RE.exec(formulaText)
      if (m) {
        let targetSheet = sheetIndex
        if (m[1] || m[2]) {
          const rawName = m[1]?.replaceAll("''", "'") ?? m[2]!
          targetSheet = sheetNames.findIndex((n) => n.toLowerCase() === rawName.toLowerCase())
        }
        if (targetSheet >= 0) {
          const c1 = columnIndex(m[3]!)
          const r1 = Number.parseInt(m[4]!, 10) - 1
          const c2 = m[5] ? columnIndex(m[5]) : c1
          const r2 = m[6] ? Number.parseInt(m[6], 10) - 1 : r1
          if (c1 >= 0 && c2 <= 16_383 && r1 >= 0 && r2 <= LAST_ROW) {
            out.push({
              kind: 'range',
              sheet: targetSheet,
              top: Math.min(r1, r2),
              bottom: Math.max(r1, r2),
              left: Math.min(c1, c2),
              right: Math.max(c1, c2)
            })
          }
        }
        i += m[0].length
        continue
      }
    }
    i += 1
  }
  return out
}

function toCellInput(raw: ParsedXlsxRawCell): CellInput {
  if (raw.kind === 'formula') {
    return { kind: 'formula', source: `=${raw.formula?.trim() ?? ''}` }
  }
  if (raw.kind === 'number' && typeof raw.value === 'number') {
    return { kind: 'number', value: raw.value }
  }
  if (raw.kind === 'boolean' && typeof raw.value === 'boolean') {
    return { kind: 'boolean', value: raw.value }
  }
  if (raw.kind === 'text' && typeof raw.value === 'string') {
    return { kind: 'text', value: raw.value }
  }
  if (raw.kind === 'error') {
    return { kind: 'formula', source: '=0' }
  }
  return { kind: 'blank' }
}

/** Evaluates uncached formulas in a parsed workbook reusing `calculateWorkbook`; unsupported formulas stay `undefined`. */
export function evaluateParsedXlsxFormulas(
  sheets: readonly ParsedXlsxEvalSheet[]
): Map<string, EvaluatedFormulaValue> {
  const cachedValues = new Map<string, Exclude<CellValue, null>>()
  const sheetInputs: SheetInput[] = sheets.map((sheet, sIdx) => {
    const rows: CellInput[][] = []
    for (const [posKey, raw] of sheet.cells) {
      const [rStr, cStr] = posKey.split(':')
      const row = Number(rStr)
      const col = Number(cStr)
      let rowArr = rows[row]
      if (!rowArr) {
        rowArr = []
        rows[row] = rowArr
      }
      rowArr[col] = toCellInput(raw)
      if (raw.kind === 'formula' && raw.value !== undefined && raw.value !== null) {
        cachedValues.set(`${sIdx}:${row}:${col}`, raw.value)
      } else if (raw.kind === 'error' && raw.value instanceof ExcelError) {
        cachedValues.set(`${sIdx}:${row}:${col}`, raw.value)
      }
    }
    return {
      name: sheet.name,
      header: false,
      rows,
      columnCount: sheet.colCount,
      formats: new Map()
    }
  })

  const calculated = calculateWorkbook(sheetInputs, { tolerateErrors: true, cachedValues })
  const out = new Map<string, EvaluatedFormulaValue>()
  for (const [key, cell] of calculated.cells) {
    out.set(key, cell.value)
  }
  return out
}
