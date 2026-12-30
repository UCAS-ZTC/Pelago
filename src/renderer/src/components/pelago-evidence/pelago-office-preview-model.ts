// Pure data models for rendering XLSX/CSV/TSV grids, DOCX blocks, and PPTX slides without HTML injection.
import {
  REVEAL_ROW_MARGIN,
  isInsideFarRevealWindow,
  needsFarSheetRevealScan,
  resolveSheetRowCap,
  type OfficeSheetParseOptions
} from './pelago-office-doc-preview-model'

export {
  parseDocxBlocksForPreview,
  parsePptxSlidesForPreview,
  type OfficeDocBlock,
  type OfficeDocParseOptions,
  type OfficeSheetParseOptions,
  type OfficeSlidePreview
} from './pelago-office-doc-preview-model'

export type OfficePreviewKind = 'xlsx' | 'csv' | 'tsv' | 'docx' | 'pptx'

export type OfficeSheetRow = {
  rowNumber: number
  lineNumber: number
  cells: string[]
}

export type OfficeSheetPreview = {
  name: string
  headers: string[]
  headerRowNumber: number
  headerLineNumber: number
  rows: OfficeSheetRow[]
}

const MAX_PREVIEW_SHEETS = 32
const MAX_PREVIEW_COLS = 40

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation'

export function isOfficeBinaryPath(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return lower.endsWith('.docx') || lower.endsWith('.xlsx') || lower.endsWith('.pptx')
}

export function detectOfficePreviewKind(
  mediaType?: string | null,
  labelOrPath?: string | null
): OfficePreviewKind | null {
  if (mediaType === XLSX_MIME) {
    return 'xlsx'
  }
  if (mediaType === DOCX_MIME) {
    return 'docx'
  }
  if (mediaType === PPTX_MIME) {
    return 'pptx'
  }
  if (mediaType === 'text/csv') {
    return 'csv'
  }
  if (mediaType === 'text/tab-separated-values') {
    return 'tsv'
  }
  const lower = (labelOrPath ?? '').toLowerCase()
  if (lower.endsWith('.xlsx')) {
    return 'xlsx'
  }
  if (lower.endsWith('.docx')) {
    return 'docx'
  }
  if (lower.endsWith('.pptx')) {
    return 'pptx'
  }
  if (lower.endsWith('.csv')) {
    return 'csv'
  }
  if (lower.endsWith('.tsv')) {
    return 'tsv'
  }
  return null
}

/** Splits `"<Sheet> · <Header>"` column names emitted by `buildXlsxCellIndex`. */
export function extractSheetAndColumn(columnName?: string | null): {
  sheetName: string | null
  colHeader: string | null
} {
  if (!columnName) {
    return { sheetName: null, colHeader: null }
  }
  const sepIdx = columnName.indexOf(' · ')
  if (sepIdx === -1) {
    return { sheetName: null, colHeader: columnName.trim() || null }
  }
  const sheetName = columnName.slice(0, sepIdx).trim() || null
  const colHeader = columnName.slice(sepIdx + 3).trim() || null
  return { sheetName, colHeader }
}

function isSequentialColHeader(parts: readonly string[]): boolean {
  if (parts.length < 2 || parts[0] !== '') { return false }
  return parts.slice(1).every((p, idx) => {
    let letters = ''
    for (let n = idx + 1; n > 0; n = Math.floor((n - 1) / 26)) {
      letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters
    }
    return p === letters
  })
}

/** Parses `=== Sheet: <name> ===` TSV snapshots (addressed or legacy) into structured workbook sheets aligned with `buildXlsxCellIndex`. */
export function parseXlsxSheetsForPreview(
  text: string,
  options?: OfficeSheetParseOptions
): {
  sheets: OfficeSheetPreview[]
  truncated: boolean
} {
  const sheets: OfficeSheetPreview[] = []
  let truncated = false
  let current: OfficeSheetPreview | null = null
  let sheetRowCount = 0
  let addressedCols = 0
  const rowCap = resolveSheetRowCap(options)
  const lines = text.split('\n')

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const lineNumber = i + 1
    const match = /^=== Sheet: (.+) ===$/.exec(line)
    if (match) {
      if (sheets.length >= MAX_PREVIEW_SHEETS) {
        truncated = true
        break
      }
      current = {
        name: match[1]!.trim().slice(0, 32) || `Sheet${sheets.length + 1}`,
        headers: [],
        headerRowNumber: 1,
        headerLineNumber: lineNumber,
        rows: []
      }
      sheetRowCount = 0
      addressedCols = 0
      sheets.push(current)
      continue
    }
    if (!current) {
      if (!line.trim()) { continue }
      current = { name: 'Sheet1', headers: [], headerRowNumber: 1, headerLineNumber: lineNumber, rows: [] }
      sheetRowCount = 0
      addressedCols = 0
      sheets.push(current)
    }
    const parts = line.split('\t')
    if (addressedCols === 0 && current.headers.length === 0 && sheetRowCount === 0 && isSequentialColHeader(parts)) {
      addressedCols = parts.length - 1
      continue
    }
    let rawCells: string[]
    if (addressedCols > 0) {
      if (parts[0] === '[Format]' || !/^\d+$/.test(parts[0] ?? '')) { continue }
      sheetRowCount = Number.parseInt(parts[0]!, 10)
      const hasRefs = parts.length - 1 > addressedCols && /^\[refs: .+\]$/.test(parts.at(-1) ?? '')
      rawCells = hasRefs ? parts.slice(1, -1) : parts.slice(1)
    } else {
      sheetRowCount += 1
      if (!line.trim()) { continue }
      rawCells = parts
    }
    if (rawCells.length > MAX_PREVIEW_COLS) { truncated = true }
    const cells = rawCells.slice(0, MAX_PREVIEW_COLS)
    if (current.headers.length === 0) {
      current.headers = cells.map((c, idx) => c.trim().slice(0, 32) || `col_${idx + 1}`)
      current.headerRowNumber = sheetRowCount
      current.headerLineNumber = lineNumber
    } else if (
      current.rows.length < rowCap ||
      isInsideFarRevealWindow(sheetRowCount, lineNumber, options)
    ) {
      current.rows.push({ rowNumber: sheetRowCount, lineNumber, cells })
    } else {
      truncated = true
    }
  }

  return { sheets, truncated }
}

/** RFC 4180 quote-aware parser for CSV/TSV snapshots aligned with `buildTabularCellIndex` 1-based row numbers. */
export function parseDelimitedTableForPreview(
  text: string,
  delimiter: ',' | '\t',
  sheetLabel: string,
  options?: OfficeSheetParseOptions
): { sheets: OfficeSheetPreview[]; truncated: boolean } {
  const rows: OfficeSheetRow[] = []
  let headers: string[] | null = null
  let headerRowNumber = 1
  let headerLineNumber = 1
  let truncated = false
  const rowCap = resolveSheetRowCap(options)
  const maxFarRevealRow = Math.max(options?.revealRowNumber ?? 0, options?.revealLineNumber ?? 0)
  const needsFarScan = needsFarSheetRevealScan(options)

  let i = text.startsWith('\uFEFF') ? 1 : 0
  const len = text.length
  let rowNumber = 1
  let lineNumber = 1

  while (i < len) {
    const startLine = lineNumber
    const cells: string[] = []
    let rowHasContent = false
    let rowEnded = false

    while (i <= len && !rowEnded) {
      let val = ''
      if (i < len && text[i] === '"') {
        i += 1
        while (i < len) {
          const ch = text[i]!
          if (ch === '"') {
            if (i + 1 < len && text[i + 1] === '"') {
              val += '"'
              i += 2
              continue
            }
            i += 1
            break
          }
          if (ch === '\n') {
            lineNumber += 1
          }
          val += ch
          i += 1
        }
        while (i < len && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') {
          i += 1
        }
      } else {
        const start = i
        while (i < len && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') {
          i += 1
        }
        val = text.slice(start, i)
      }
      if (val.trim().length > 0) {
        rowHasContent = true
      }
      if (cells.length < MAX_PREVIEW_COLS) {
        cells.push(val.trim())
      } else {
        truncated = true
      }
      if (i < len && text[i] === delimiter) {
        i += 1
      } else {
        if (i < len && text[i] === '\r') {
          i += 1
        }
        if (i < len && text[i] === '\n') {
          i += 1
          lineNumber += 1
        }
        rowEnded = true
      }
    }

    if (rowHasContent) {
      if (headers === null) {
        headers = cells.map(
          (c, idx) => c.replace(/\s+/g, ' ').trim().slice(0, 64) || `col_${idx + 1}`
        )
        headerRowNumber = rowNumber
        headerLineNumber = startLine
      } else if (
        rows.length < rowCap ||
        isInsideFarRevealWindow(rowNumber, startLine, options)
      ) {
        rows.push({ rowNumber, lineNumber: startLine, cells })
      } else {
        truncated = true
        if (!needsFarScan || (rowNumber > maxFarRevealRow + REVEAL_ROW_MARGIN && startLine > maxFarRevealRow + REVEAL_ROW_MARGIN)) {
          break
        }
      }
    }
    rowNumber += 1
  }

  if (!headers) {
    return { sheets: [], truncated }
  }
  return {
    sheets: [
      {
        name: sheetLabel,
        headers,
        headerRowNumber,
        headerLineNumber,
        rows
      }
    ],
    truncated
  }
}
