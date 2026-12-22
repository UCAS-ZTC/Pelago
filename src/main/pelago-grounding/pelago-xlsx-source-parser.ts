// Pure-TS zero-dependency XLSX workbook extractor for Pelago 0-Token Source Grounding (linear O(N) XML scan).
import { PELAGO_ARTIFACT_MAX_SOURCE_BYTES } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { sha256Buffer } from './pelago-document-source-constants'
import { formatXlsxDocumentMap, type XlsxSheetSummary } from './pelago-document-index'
import { cleanInlineCell } from './pelago-ooxml-source-parser'
import {
  decodeXmlEntities,
  extractXmlAttr,
  scanXmlElements,
  stripXmlElements
} from './pelago-ooxml-xml-scan'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'
import {
  formatExcelSerialDate,
  parseExcelWorkbookDateStyles,
  type ExcelWorkbookDateStyles
} from './pelago-xlsx-dates'
import {
  formatExcelStyledNumber,
  parseExcelWorkbookNumberFormats,
  parseWorksheetMergeCells,
  type ExcelNumberFormatStyle
} from './pelago-xlsx-number-formats'
import { parseXlsxSharedStrings, resolveXlsxWorkbookSheets } from './pelago-xlsx-workbook-meta'

export const XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const MAX_XLSX_ROWS_PER_SHEET = 2_000
const MAX_XLSX_COLS = 64
const MAX_XLSX_CELLS_PER_ROW = 512

const T_TAGS = new Set(['t'])
const RPH_TAGS = new Set(['rPh'])
const ROW_TAGS = new Set(['row'])
const CELL_TAGS = new Set(['c'])
const VAL_TAGS = new Set(['v'])
const FORMULA_TAGS = new Set(['f'])

function colLettersToZeroIndex(ref: string): number {
  let idx = 0
  let len = 0
  for (let i = 0; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i)
    const upper = code >= 97 && code <= 122 ? code - 32 : code
    if (upper < 65 || upper > 90) {
      break
    }
    idx = idx * 26 + (upper - 64)
    len += 1
  }
  return len === 0 ? -1 : idx - 1
}

function readCellText(
  cellAttrs: string,
  cellBody: string | null,
  sharedStrings: readonly string[],
  dateStyles: ExcelWorkbookDateStyles,
  numberFormats: ReadonlyMap<number, ExcelNumberFormatStyle>
): string {
  if (!cellBody) {
    return ''
  }
  const type = extractXmlAttr(cellAttrs, 't') ?? ''
  if (type === 'inlineStr') {
    const cleanBody = stripXmlElements(cellBody, RPH_TAGS)
    let out = ''
    scanXmlElements(cleanBody, T_TAGS, (t) => {
      if (t.inner) {
        out += decodeXmlEntities(t.inner)
      }
    })
    return cleanInlineCell(out)
  }
  const found: { value: string | null } = { value: null }
  scanXmlElements(cellBody, VAL_TAGS, (v) => {
    found.value = v.inner ? decodeXmlEntities(v.inner) : ''
    return false
  })
  const trimmedRaw = found.value?.trim() ?? ''
  if (trimmedRaw.length === 0) {
    let hasFormula = false
    let formulaExpr = ''
    scanXmlElements(cellBody, FORMULA_TAGS, (f) => {
      hasFormula = true
      formulaExpr = f.inner ? cleanInlineCell(decodeXmlEntities(f.inner)) : ''
      return false
    })
    if (hasFormula) {
      return formulaExpr ? `[formula: =${formulaExpr.slice(0, 120)}]` : '[formula: uncached]'
    }
    return ''
  }
  if (type === 's') {
    const idx = Number.parseInt(trimmedRaw, 10)
    return Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length
      ? cleanInlineCell(sharedStrings[idx]!)
      : ''
  }
  if (type === 'b') {
    return trimmedRaw === '1' ? 'TRUE' : 'FALSE'
  }
  if (type === '' || type === 'n') {
    const styleRaw = extractXmlAttr(cellAttrs, 's')
    const styleIdx = styleRaw ? Number.parseInt(styleRaw, 10) : Number.NaN
    if (Number.isInteger(styleIdx)) {
      const dateKind = dateStyles.styleDateKinds.get(styleIdx)
      if (dateKind) {
        const formatted = formatExcelSerialDate(Number(trimmedRaw), dateKind, dateStyles.date1904)
        if (formatted) {
          return formatted
        }
      }
      const numFmt = numberFormats.get(styleIdx)
      if (numFmt) {
        const formatted = formatExcelStyledNumber(Number(trimmedRaw), numFmt)
        if (formatted) {
          return formatted
        }
      }
    }
  }
  return cleanInlineCell(found.value!)
}

function sanitizeSheetRowLine(line: string): string {
  // Prevent a cell value from spoofing a `=== Sheet: ... ===` delimiter parsed by `buildXlsxCellIndex`.
  return /^=== Sheet: .+ ===$/.test(line) ? line.replace(/^===/, '= ==') : line
}

/** Extracts sheet-delimited TSV text and workbook structure map from a local `.xlsx` workbook. */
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
  const sheets = resolveXlsxWorkbookSheets(zip, wbXml)
  if (sheets.length === 0) {
    throw new Error(`"${label}" is not a valid Excel .xlsx workbook (no worksheets found).`)
  }
  const stylesXml = zip.readXmlEntry('xl/styles.xml')
  const dateStyles = parseExcelWorkbookDateStyles(wbXml, stylesXml)
  const numberFormats = parseExcelWorkbookNumberFormats(stylesXml)
  const sharedStrings = parseXlsxSharedStrings(zip.readXmlEntry('xl/sharedStrings.xml'))
  const requestedSheet = options?.sheetName?.trim()
  let targetSheets = sheets
  let activeSheetName: string | undefined
  if (requestedSheet) {
    const lowerReq = requestedSheet.toLowerCase()
    const exact = sheets.find((s) => s.name.trim().toLowerCase() === lowerReq)
    let matched = exact
    if (!matched) {
      const partials = sheets.filter((s) => s.name.toLowerCase().includes(lowerReq))
      if (partials.length > 1) {
        throw new Error(
          `Worksheet "${requestedSheet}" is ambiguous in "${label}". Matching sheets: ${partials.map((s) => `"${s.name}"`).join(', ')}. Specify the exact sheet name.`
        )
      }
      matched = partials[0]
    }
    if (!matched) {
      throw new Error(
        `Worksheet "${requestedSheet}" not found in "${label}". Available sheets: ${sheets.map((s) => `"${s.name}"`).join(', ')}.`
      )
    }
    targetSheets = [matched]
    activeSheetName = matched.name
  }
  const targetSet = new Set(targetSheets.map((s) => s.path))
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

  for (const sheet of sheets) {
    const xml = zip.readXmlEntry(sheet.path)
    if (!xml) {
      continue
    }
    const emitThisSheet = targetSet.has(sheet.path)
    const safeSheetName = sheet.name.replace(/===/g, '').trim() || 'Sheet'
    let canEmit = emitThisSheet && byteBudget > 0
    if (emitThisSheet && !canEmit) {
      truncated = true
    } else if (canEmit && !appendLine(`=== Sheet: ${safeSheetName} ===`)) {
      canEmit = false
    }
    const merges = canEmit ? parseWorksheetMergeCells(xml, MAX_XLSX_ROWS_PER_SHEET, MAX_XLSX_COLS) : null
    const mergedAnchorValues = new Map<string, string>()
    let expectedRowNum = 1
    let rowCount = 0
    let nonEmptyRows = 0
    let maxColSeen = 0
    let headers: string[] = []
    scanXmlElements(xml, ROW_TAGS, (row) => {
      if (rowCount >= MAX_XLSX_ROWS_PER_SHEET) {
        if (emitThisSheet) { truncated = true }
        return false
      }
      const rawRowAttr = extractXmlAttr(row.attrs, 'r')
      const parsedRowNum = rawRowAttr ? Number.parseInt(rawRowAttr, 10) : Number.NaN
      const excelRowNum =
        Number.isInteger(parsedRowNum) && parsedRowNum >= expectedRowNum ? parsedRowNum : expectedRowNum
      const cols: string[] = []
      if (row.inner) {
        let fallbackCol = 0
        scanXmlElements(
          row.inner,
          CELL_TAGS,
          (cell) => {
            const ref = extractXmlAttr(cell.attrs, 'r')
            const colIdx = ref ? colLettersToZeroIndex(ref) : fallbackCol
            fallbackCol = colIdx >= 0 ? colIdx + 1 : fallbackCol + 1
            if (colIdx < 0 || colIdx >= MAX_XLSX_COLS) { return true }
            const val = readCellText(cell.attrs, cell.inner, sharedStrings, dateStyles, numberFormats)
            if (val) {
              while (cols.length <= colIdx) { cols.push('') }
              cols[colIdx] = val
              if (merges) {
                const anchorKey = `${excelRowNum}:${colIdx}`
                if (merges.anchorKeys.has(anchorKey)) { mergedAnchorValues.set(anchorKey, val) }
              }
            }
            return true
          },
          MAX_XLSX_CELLS_PER_ROW
        )
      }
      const followers = merges?.followersByRow.get(excelRowNum)
      if (followers) {
        for (const { col, anchorKey } of followers) {
          const inherited = mergedAnchorValues.get(anchorKey)
          if (inherited && !cols[col]) {
            while (cols.length <= col) { cols.push('') }
            cols[col] = inherited
          }
        }
      }
      if (cols.some(Boolean)) {
        if (excelRowNum > MAX_XLSX_ROWS_PER_SHEET) {
          if (emitThisSheet) { truncated = true }
          return false
        }
        nonEmptyRows += 1
        maxColSeen = Math.max(maxColSeen, cols.length)
        if (headers.length === 0) {
          headers = cols.filter(Boolean).slice(0, 8).map((c) => c.slice(0, 40))
        }
        if (canEmit) {
          while (expectedRowNum < excelRowNum) {
            if (!appendLine('')) { canEmit = false; break }
            expectedRowNum += 1
            rowCount += 1
          }
          if (canEmit) {
            rowCount += 1
            expectedRowNum += 1
            if (!appendLine(sanitizeSheetRowLine(cols.join('\t')))) { canEmit = false }
          }
        } else {
          rowCount += 1
          expectedRowNum = excelRowNum + 1
        }
      }
      return true
    })
    sheetSummaries.push({ name: safeSheetName, rows: nonEmptyRows, cols: maxColSeen, headers })
  }

  return {
    text: outLines.join('\n'),
    mediaType: XLSX_MEDIA_TYPE,
    pageCount: sheets.length,
    rawFileSha256: sha256Buffer(data),
    ...(truncated ? { truncated: true } : {}),
    documentMap: formatXlsxDocumentMap({ label, sheets: sheetSummaries, activeSheet: activeSheetName })
  }
}
