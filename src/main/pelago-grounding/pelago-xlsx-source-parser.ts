// Pure-TS zero-dependency XLSX workbook extractor with cell addresses, formula evaluation, ref notes & formats.
import { PELAGO_ARTIFACT_MAX_SOURCE_BYTES } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { columnLetters } from '../pelago-office-files/pelago-xlsx-cells'
import { sha256Buffer } from './pelago-document-source-constants'
import { formatXlsxDocumentMap, type XlsxSheetSummary } from './pelago-document-index'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'
import {
  detectSheetColumnFormats,
  formatXlsxTypedValue,
  parseWorksheetXml,
  type ParsedWorksheet,
  type ParsedWorksheetCell
} from './pelago-xlsx-cell-reader'
import { parseExcelWorkbookDateStyles } from './pelago-xlsx-dates'
import { inspectFormulaReferences, type XlsxRefInspectSheet } from './pelago-xlsx-formula-refs'
import { parseExcelWorkbookNumberFormats } from './pelago-xlsx-number-formats'
import { evaluateParsedXlsxFormulas } from './pelago-xlsx-read-eval'
import { extractWorksheetExtras, type XlsxWorksheetExtras } from './pelago-xlsx-sheet-extras'
import { parseXlsxSharedStrings, resolveXlsxWorkbookSheets } from './pelago-xlsx-workbook-meta'

export const XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const MAX_ROW_REF_NOTES = 6

function formatFormulaCellDisplay(cell: ParsedWorksheetCell): string {
  const expr = cell.formula ? `=${cell.formula.slice(0, 120)}` : ''
  if (cell.value === undefined) {
    return expr ? `[uncalculated] (${expr})` : '[uncalculated]'
  }
  const val = cell.displayText || '""'
  return expr ? `${val} (${expr})` : val
}

function isTextOnlyRow(cells: ReadonlyMap<number, ParsedWorksheetCell>): boolean {
  let hasText = false
  for (const cell of cells.values()) {
    if (cell.kind === 'text') { hasText = true }
    else if (cell.kind === 'number' || cell.kind === 'formula') { return false }
  }
  return hasText
}

function isMergedBannerRow(cells: ReadonlyMap<number, ParsedWorksheetCell>): boolean {
  const first = cells.get(0)
  if (!first || first.mergedFrom || cells.size < 2) {
    return false
  }
  for (const [col, cell] of cells) {
    if (col > 0 && cell.mergedFrom !== first) {
      return false
    }
  }
  return true
}

function detectHeaderRowIndex(sheet: ParsedWorksheet): number {
  if (sheet.rows.length < 2) {
    return -1
  }
  let idx = 0
  while (idx < sheet.rows.length - 1 && isMergedBannerRow(sheet.rows[idx]!.cells)) {
    idx += 1
  }
  return idx < sheet.rows.length - 1 && isTextOnlyRow(sheet.rows[idx]!.cells) ? idx : -1
}

function sanitizeSheetCellText(text: string): string {
  return /^=== Sheet: .+ ===$/.test(text) ? text.replace(/^===/, '= ==') : text
}

/** Extracts addressed sheet-delimited TSV text, evaluated formulas, formats, and workbook map from `.xlsx`. */
export function extractXlsxGroundingSource(
  data: Uint8Array,
  label = 'workbook.xlsx',
  maxTextBytes = PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  options?: { sheetName?: string }
): {
  text: string
  mediaType: string
  pageCount: number
  rawFileSha256: string
  truncated?: boolean
  documentMap?: string
} {
  const zip = openOoxmlZipArchive(data, label)
  const wbXml = zip.readXmlEntry('xl/workbook.xml')
  const sheetEntries = resolveXlsxWorkbookSheets(zip, wbXml)
  if (sheetEntries.length === 0) {
    throw new Error(`"${label}" is not a valid Excel .xlsx workbook (no worksheets found).`)
  }
  const stylesXml = zip.readXmlEntry('xl/styles.xml')
  const dateStyles = parseExcelWorkbookDateStyles(wbXml, stylesXml)
  const numberFormats = parseExcelWorkbookNumberFormats(stylesXml)
  const sharedStrings = parseXlsxSharedStrings(zip.readXmlEntry('xl/sharedStrings.xml'))

  const requestedSheet = options?.sheetName?.trim()
  let targetEntries = sheetEntries
  let activeSheetName: string | undefined
  if (requestedSheet) {
    const lowerReq = requestedSheet.toLowerCase()
    const exact = sheetEntries.find((s) => s.name.trim().toLowerCase() === lowerReq)
    let matched = exact
    if (!matched) {
      const partials = sheetEntries.filter((s) => s.name.toLowerCase().includes(lowerReq))
      if (partials.length > 1) {
        throw new Error(
          `Worksheet "${requestedSheet}" is ambiguous in "${label}". Matching sheets: ${partials.map((s) => `"${s.name}"`).join(', ')}. Specify the exact sheet name.`
        )
      }
      matched = partials[0]
    }
    if (!matched) {
      throw new Error(
        `Worksheet "${requestedSheet}" not found in "${label}". Available sheets: ${sheetEntries.map((s) => `"${s.name}"`).join(', ')}.`
      )
    }
    targetEntries = [matched]
    activeSheetName = matched.name
  }
  const targetPaths = new Set(targetEntries.map((s) => s.path))

  const parsedSheets: { path: string; sheet: ParsedWorksheet; extras: XlsxWorksheetExtras }[] = []
  let needsEval = false
  for (const entry of sheetEntries) {
    const xml = zip.readXmlEntry(entry.path)
    if (!xml) { continue }
    const sheet = parseWorksheetXml({
      name: entry.name,
      xml,
      sharedStrings,
      dateStyles,
      numberFormats
    })
    parsedSheets.push({ path: entry.path, sheet, extras: extractWorksheetExtras(zip, entry.path, xml) })
    if (sheet.hasUncachedFormula && targetPaths.has(entry.path)) {
      needsEval = true
    }
  }

  if (needsEval) {
    const evaluated = evaluateParsedXlsxFormulas(
      parsedSheets.map(({ sheet }) => ({
        name: sheet.name,
        rowCount: sheet.maxRowCount,
        colCount: sheet.maxCol,
        cells: sheet.rawCells
      }))
    )
    for (let sIdx = 0; sIdx < parsedSheets.length; sIdx += 1) {
      const { sheet } = parsedSheets[sIdx]!
      for (const [posKey, cell] of sheet.rawCells) {
        if (cell.kind !== 'formula' || cell.value !== undefined) { continue }
        const val = evaluated.get(`${sIdx}:${posKey}`)
        if (val !== undefined) {
          cell.value = val
          cell.displayText = formatXlsxTypedValue(val, cell.styleIdx, dateStyles, numberFormats)
        }
      }
    }
  }

  const inspectSheets: XlsxRefInspectSheet[] = parsedSheets.map(({ sheet }) => {
    const headerIdx = detectHeaderRowIndex(sheet)
    return {
      name: sheet.name,
      rowCount: sheet.maxRowCount,
      colCount: sheet.maxCol,
      hasHeader: headerIdx >= 0,
      firstDataRow: headerIdx >= 0 ? sheet.rows[headerIdx]!.excelRowNum : 0,
      getCell: (r, c) => {
        const cell = sheet.rawCells.get(`${r}:${c}`)
        if (!cell) { return null }
        return {
          kind: cell.kind,
          displayText: cell.displayText,
          isTextValue: typeof cell.value === 'string'
        }
      },
      getRowLabel: (r) => sheet.rowLabels.get(r) ?? ''
    }
  })

  const sheetSummaries: XlsxSheetSummary[] = []
  const outLines: string[] = []
  let byteBudget = maxTextBytes
  let truncated = false
  const appendLine = (line: string): boolean => {
    const cost = Buffer.byteLength(line, 'utf8') + 1
    if (cost > byteBudget) {
      byteBudget = 0
      truncated = true
      return false
    }
    outLines.push(line)
    byteBudget -= cost
    return true
  }

  for (let sIdx = 0; sIdx < parsedSheets.length; sIdx += 1) {
    const { path, sheet, extras } = parsedSheets[sIdx]!
    const emitThisSheet = targetPaths.has(path)
    if (emitThisSheet && sheet.truncatedRows) { truncated = true }

    const headerIdx = detectHeaderRowIndex(sheet)
    const headerSampleRow = headerIdx >= 0 ? sheet.rows[headerIdx] : sheet.rows[0]
    const firstRowHeaders: string[] = []
    if (headerSampleRow) {
      for (let c = 0; c < sheet.maxCol && firstRowHeaders.length < 8; c += 1) {
        const cell = headerSampleRow.cells.get(c)
        if (cell) {
          const text = cell.kind === 'formula' ? formatFormulaCellDisplay(cell) : cell.displayText
          if (text) { firstRowHeaders.push(text.slice(0, 40)) }
        }
      }
    }
    sheetSummaries.push({
      name: sheet.safeName,
      rows: sheet.rows.length,
      cols: sheet.maxCol,
      headers: firstRowHeaders,
      ...(extras.merges.length > 0 ? { merges: extras.merges, totalMerges: extras.totalMerges } : {}),
      ...(extras.autoFilter ? { autoFilter: extras.autoFilter } : {}),
      ...(extras.frozenRows ? { frozenRows: extras.frozenRows } : {}),
      ...(extras.frozenCols ? { frozenCols: extras.frozenCols } : {}),
      ...(extras.charts.length > 0 ? { charts: extras.charts } : {})
    })

    if (!emitThisSheet) { continue }
    if (byteBudget <= 0) { truncated = true; continue }
    if (!appendLine(`=== Sheet: ${sheet.safeName} ===`)) { continue }
    if (sheet.rows.length === 0 || sheet.maxCol === 0) { continue }

    const colHeader = `\t${Array.from({ length: sheet.maxCol }, (_, c) => columnLetters(c)).join('\t')}`
    if (!appendLine(colHeader)) { continue }

    const hasHeader = headerIdx >= 0
    const colFormats = detectSheetColumnFormats({
      sheet,
      skipFirstRow: hasHeader,
      dateStyles,
      numberFormats
    })
    const formatLine = colFormats.some(Boolean)
      ? `[Format]\t${colFormats.map((f) => f ?? '').join('\t')}`
      : null

    if (formatLine && !hasHeader && !appendLine(formatLine)) { continue }

    for (let i = 0; i < sheet.rows.length; i += 1) {
      const row = sheet.rows[i]!
      const row0 = row.excelRowNum - 1
      const refNotes: string[] = []
      const seenRefs = new Set<string>()
      let lastNonEmptyCol = -1
      const cellTexts: string[] = Array.from({ length: sheet.maxCol }, () => '')

      for (const [col, cell] of row.cells) {
        const rendered = cell.mergedFrom
          ? cell.mergedFrom.displayText
          : cell.kind === 'formula'
            ? formatFormulaCellDisplay(cell)
            : cell.displayText
        if (rendered) {
          cellTexts[col] = sanitizeSheetCellText(rendered)
          if (col > lastNonEmptyCol) { lastNonEmptyCol = col }
        }
        if (cell.kind === 'formula' && !cell.mergedFrom && cell.formula) {
          const notes = inspectFormulaReferences({
            sheets: inspectSheets,
            sheetIndex: sIdx,
            row: row0,
            col,
            formulaText: cell.formula,
            mode: 'read',
            maxItems: MAX_ROW_REF_NOTES
          })
          for (const note of notes) {
            if (!seenRefs.has(note) && refNotes.length < MAX_ROW_REF_NOTES) {
              seenRefs.add(note)
              refNotes.push(note)
            }
          }
        }
      }

      if (lastNonEmptyCol < 0) { continue }
      const emittedCols =
        refNotes.length > 0 ? cellTexts : cellTexts.slice(0, lastNonEmptyCol + 1)
      const suffix = refNotes.length > 0 ? `\t[refs: ${refNotes.join('; ')}]` : ''
      if (!appendLine(`${row.excelRowNum}\t${emittedCols.join('\t')}${suffix}`)) { break }
      if (i === headerIdx && formatLine && hasHeader && !appendLine(formatLine)) { break }
    }
  }

  return {
    text: outLines.join('\n'),
    mediaType: XLSX_MEDIA_TYPE,
    pageCount: sheetEntries.length,
    rawFileSha256: sha256Buffer(data),
    ...(truncated ? { truncated: true } : {}),
    documentMap: formatXlsxDocumentMap({ label, sheets: sheetSummaries, activeSheet: activeSheetName })
  }
}
