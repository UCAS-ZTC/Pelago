// Pure-TS objective .xlsx workbook summary extractor for deliverable check records.
// Reuses pelago-grounding XML/formula parsers with zero Electron imports and ASCII-safe regexes.
import { openOoxmlZipArchive } from '../../pelago-grounding/pelago-ooxml-zip'
import {
  formatXlsxTypedValue,
  parseWorksheetXml,
  type ParsedWorksheet
} from '../../pelago-grounding/pelago-xlsx-cell-reader'
import { parseExcelWorkbookDateStyles } from '../../pelago-grounding/pelago-xlsx-dates'
import { parseExcelWorkbookNumberFormats } from '../../pelago-grounding/pelago-xlsx-number-formats'
import { evaluateParsedXlsxFormulas } from '../../pelago-grounding/pelago-xlsx-read-eval'
import {
  parseXlsxSharedStrings,
  resolveXlsxWorkbookSheets
} from '../../pelago-grounding/pelago-xlsx-workbook-meta'
import { columnLetters } from '../../pelago-office-files/pelago-xlsx-cells'
import { ExcelError } from '../../pelago-office-files/pelago-xlsx-values'
import { findXlsxGaps, type PelagoXlsxGaps } from './pelago-deliverable-xlsx-gaps'

const MAX_REPORTED_SHEETS = 12
const MAX_REPORTED_ERROR_SAMPLES = 4
const MAX_REPORTED_TOTALS = 6

const KNOWN_EXCEL_ERROR_RE = /^#(?:DIV\/0!|VALUE!|NUM!|REF!|NAME\?|N\/A|NULL!)$/
const TOTAL_FORMULA_RE = /\b(?:SUM|SUBTOTAL|SUMIF|SUMIFS|SUMPRODUCT)\s*\(/i
// Why String.raw: the orcad bundle must stay ASCII, and formatters unescape \uXXXX in regex literals.
const TOTAL_LABEL_RE = new RegExp(
  String.raw`\u5408\u8ba1|\u603b\u8ba1|\u5c0f\u8ba1|\u6c47\u603b|\u5408\u8a08|\u7e3d\u8a08|\u5c0f\u8a08|\u5f59\u7e3d|\btotal\b|\bsubtotal\b|\bgrand\s+total\b`,
  'i'
)

export type PelagoDeliverableXlsxSheetFact = {
  name: string
  rows: number
  cols: number
}

export type PelagoDeliverableXlsxFact = {
  sheets: PelagoDeliverableXlsxSheetFact[]
  totalSheetCount: number
  formulaCount: number
  errorCellCount: number
  errorSamples?: string[]
  totals: string[]
} & PelagoXlsxGaps

function isErrorCell(value: unknown, kind: string, displayText: string): boolean {
  return kind === 'error' || value instanceof ExcelError || KNOWN_EXCEL_ERROR_RE.test(displayText)
}

function cleanLabel(raw: string | undefined): string {
  return raw ? raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 28) : ''
}

function cellPlace(sheetName: string, multiSheet: boolean, row0: number, col0: number): string {
  const ref = `${columnLetters(col0)}${row0 + 1}`
  return multiSheet ? `${sheetName}!${ref}` : ref
}

/** Extracts sheet dimensions, formula count, error cell count, and top total values from `.xlsx` bytes. */
export function analyzeXlsxObjectiveFacts(
  bytes: Uint8Array,
  label = 'workbook.xlsx'
): PelagoDeliverableXlsxFact {
  const zip = openOoxmlZipArchive(bytes, label)
  const wbXml = zip.readXmlEntry('xl/workbook.xml')
  const sheetEntries = resolveXlsxWorkbookSheets(zip, wbXml)
  if (sheetEntries.length === 0) {
    throw new Error(`"${label}" has no worksheets.`)
  }
  const stylesXml = zip.readXmlEntry('xl/styles.xml')
  const dateStyles = parseExcelWorkbookDateStyles(wbXml, stylesXml)
  const numberFormats = parseExcelWorkbookNumberFormats(stylesXml)
  const sharedStrings = parseXlsxSharedStrings(zip.readXmlEntry('xl/sharedStrings.xml'))

  const parsedSheets: ParsedWorksheet[] = []
  let needsEval = false
  for (const entry of sheetEntries) {
    const xml = zip.readXmlEntry(entry.path)
    if (!xml) {
      continue
    }
    const sheet = parseWorksheetXml({
      name: entry.name,
      xml,
      sharedStrings,
      dateStyles,
      numberFormats
    })
    parsedSheets.push(sheet)
    if (sheet.hasUncachedFormula) {
      needsEval = true
    }
  }
  if (parsedSheets.length === 0) {
    throw new Error(`"${label}" worksheets could not be read.`)
  }

  if (needsEval) {
    const evaluated = evaluateParsedXlsxFormulas(
      parsedSheets.map((sheet) => ({
        name: sheet.name,
        rowCount: sheet.maxRowCount,
        colCount: sheet.maxCol,
        cells: sheet.rawCells
      }))
    )
    for (let sIdx = 0; sIdx < parsedSheets.length; sIdx += 1) {
      const sheet = parsedSheets[sIdx]!
      for (const [posKey, cell] of sheet.rawCells) {
        if (cell.kind !== 'formula' || cell.value !== undefined) {
          continue
        }
        const val = evaluated.get(`${sIdx}:${posKey}`)
        if (val !== undefined) {
          cell.value = val
          cell.displayText = formatXlsxTypedValue(val, cell.styleIdx, dateStyles, numberFormats)
        }
      }
    }
  }

  const multiSheet = parsedSheets.length > 1
  const sheets: PelagoDeliverableXlsxSheetFact[] = parsedSheets
    .slice(0, MAX_REPORTED_SHEETS)
    .map((sheet) => ({
      name: sheet.safeName.slice(0, 48),
      rows: sheet.rows.length,
      cols: sheet.maxCol
    }))

  let formulaCount = 0
  let errorCellCount = 0
  const errorSamples: string[] = []
  const labeledTotals: string[] = []
  const sumFormulaTotals: string[] = []
  const seenTotalKeys = new Set<string>()

  for (const sheet of parsedSheets) {
    for (const [posKey, cell] of sheet.rawCells) {
      const sep = posKey.indexOf(':')
      const row0 = Number.parseInt(posKey.slice(0, sep), 10)
      const col0 = Number.parseInt(posKey.slice(sep + 1), 10)
      if (!Number.isInteger(row0) || !Number.isInteger(col0)) {
        continue
      }
      if (cell.kind === 'formula') {
        formulaCount += 1
      }
      if (isErrorCell(cell.value, cell.kind, cell.displayText)) {
        errorCellCount += 1
        if (errorSamples.length < MAX_REPORTED_ERROR_SAMPLES) {
          const place = cellPlace(sheet.safeName, multiSheet, row0, col0)
          errorSamples.push(`${place}=${cell.displayText || '#VALUE!'}`)
        }
        continue
      }
      if (!cell.displayText) {
        continue
      }
      const rowLabel = cleanLabel(sheet.rowLabels.get(row0))
      const isTotalRow = Boolean(rowLabel && TOTAL_LABEL_RE.test(rowLabel))
      const isSumFormula =
        cell.kind === 'formula' && Boolean(cell.formula && TOTAL_FORMULA_RE.test(cell.formula))
      if (!isTotalRow && !isSumFormula) {
        continue
      }
      if (isTotalRow && cell.kind !== 'formula' && cell.kind !== 'number') {
        continue
      }
      const place = cellPlace(sheet.safeName, multiSheet, row0, col0)
      if (seenTotalKeys.has(place)) {
        continue
      }
      seenTotalKeys.add(place)
      const labelPart = rowLabel ? ` (${rowLabel})` : ''
      const entry = `${place}${labelPart}=${cell.displayText.slice(0, 40)}`
      if (isTotalRow) {
        labeledTotals.push(entry)
      } else {
        sumFormulaTotals.push(entry)
      }
    }
  }

  const totals = [...labeledTotals, ...sumFormulaTotals].slice(0, MAX_REPORTED_TOTALS)
  return {
    sheets,
    totalSheetCount: parsedSheets.length,
    formulaCount,
    errorCellCount,
    ...(errorSamples.length > 0 ? { errorSamples } : {}),
    totals,
    // A long label is a sentence about the total, not the name of its row.
    ...findXlsxGaps(parsedSheets, (label) => label.length <= 12 && TOTAL_LABEL_RE.test(label))
  }
}
