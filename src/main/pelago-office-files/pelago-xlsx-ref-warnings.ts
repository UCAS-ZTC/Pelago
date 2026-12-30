// Collects write-time warnings for Excel formulas that reference empty or text cells.
import {
  inspectFormulaReferences,
  type XlsxRefInspectSheet
} from '../pelago-grounding/pelago-xlsx-formula-refs'
import { columnLetters, type WorkbookSheet } from './pelago-xlsx-cells'
import type { FormulaCell } from './pelago-xlsx-formula-eval'
import { ExcelError } from './pelago-xlsx-values'

export type XlsxFormulaRefWarning = {
  sheet: string
  cell: string
  formula: string
  refs: string[]
}

function shownSheetVal(value: number | string | boolean | ExcelError | undefined): string {
  return value instanceof ExcelError
    ? value.code
    : typeof value === 'boolean'
      ? String(value).toUpperCase()
      : String(value ?? '')
}

/** Collects warnings for formulas in a written workbook that reference empty or text cells. */
export function collectWrittenFormulaRefWarnings(
  sheets: readonly WorkbookSheet[],
  cells: ReadonlyMap<string, FormulaCell>
): XlsxFormulaRefWarning[] {
  if (cells.size === 0) {
    return []
  }
  const inspectSheets: XlsxRefInspectSheet[] = sheets.map((sheet, sIdx) => ({
    name: sheet.name,
    rowCount: sheet.rows.length,
    colCount: sheet.columnCount,
    hasHeader: sheet.header,
    firstDataRow: sheet.titleRowCount + (sheet.header ? 1 : 0),
    getCell: (r, c) => {
      const input = sheet.rows[r]?.[c]
      if (!input || input.kind === 'blank') {
        return null
      }
      if (input.kind === 'formula') {
        const calc = cells.get(`${sIdx}:${r}:${c}`)
        return {
          kind: 'formula',
          displayText: calc?.value === undefined ? '' : shownSheetVal(calc.value),
          isTextValue: typeof calc?.value === 'string'
        }
      }
      return { kind: input.kind, displayText: shownSheetVal(input.value) }
    },
    getRowLabel: (r) => {
      const label = sheet.rows[r]?.find((entry) => entry.kind === 'text')
      return label?.kind === 'text' ? label.value.trim().slice(0, 40) : ''
    }
  }))
  const warnings: XlsxFormulaRefWarning[] = []
  for (const cell of cells.values()) {
    const refs = inspectFormulaReferences({
      sheets: inspectSheets,
      sheetIndex: cell.sheet,
      row: cell.row,
      col: cell.column,
      formulaText: cell.text,
      mode: 'write',
      maxItems: 4
    })
    if (refs.length > 0) {
      warnings.push({
        sheet: sheets[cell.sheet]!.name,
        cell: `${columnLetters(cell.column)}${cell.row + 1}`,
        formula: `=${cell.text}`,
        refs
      })
    }
  }
  return warnings
}
