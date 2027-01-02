// Reads all worksheets of an `.xlsx` file, with the values of formulas that were saved without one.
import { ExcelError } from '../pelago-office-files/pelago-xlsx-values'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'
import { formatXlsxTypedValue, parseWorksheetXml, type ParsedWorksheet } from './pelago-xlsx-cell-reader'
import { parseExcelWorkbookDateStyles } from './pelago-xlsx-dates'
import { findFormulaSlips, type FormulaSlip, type SlipSheet } from './pelago-xlsx-formula-slips'
import { parseExcelWorkbookNumberFormats } from './pelago-xlsx-number-formats'
import { evaluateParsedXlsxFormulas } from './pelago-xlsx-read-eval'
import { parseXlsxSharedStrings, resolveXlsxWorkbookSheets } from './pelago-xlsx-workbook-meta'

export function readXlsxWorksheets(bytes: Uint8Array, label = 'workbook.xlsx'): ParsedWorksheet[] {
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
  return parsedSheets
}

export const slipSheetsOf = (sheets: readonly ParsedWorksheet[]): SlipSheet[] =>
  sheets.map((sheet) => ({
    name: sheet.safeName,
    labelOf: (row) => sheet.rowLabels.get(row) ?? '',
    cells: new Map(
      [...sheet.rawCells].map(([place, { kind, formula, value, displayText }]) => [
        place,
        {
          ...(kind === 'formula' && formula ? { formula } : {}),
          isNumber: typeof value === 'number',
          isError: kind === 'error' || value instanceof ExcelError || /^#(?:DIV\/0!|VALUE!|NUM!|REF!|NAME\?|N\/A|NULL!)$/.test(displayText),
          shown: displayText
        }
      ])
    )
  }))

/** For whoever just wrote the file: formulas that are plainly off, one line each. Errors are told there already. */
export function formulaSlipLines(bytes: Uint8Array): string[] {
  let slips: FormulaSlip[] = []
  try {
    slips = findFormulaSlips(slipSheetsOf(readXlsxWorksheets(bytes))).filter(({ isError }) => !isError)
  } catch {
    // Reading it back says nothing about the file that was just written.
  }
  return slips.length > 0 ? ['Look at these formulas, they seem off:', ...slips.map(({ words }) => `- ${words}`)] : []
}
