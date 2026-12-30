// The model of a workbook to write, and the checks on what the caller sent.
import { OfficeInputError } from './pelago-office-xml'
import { parseDateTextToExcelSerial, parseNumberOrDateFormat } from './pelago-xlsx-dates'
import {
  ALLOWED_SHEET_KEYS,
  assertAllowedKeys,
  assertFormatItemKeys,
  readChartInputs,
  readColumnWidths,
  readFilterFlag,
  readTitleLines,
  readTotalRows,
  readWrapColumns,
  type ChartInput
} from './pelago-xlsx-options'

export const MAX_SHEETS = 20
export const MAX_SHEET_ROWS = 20_000
export const MAX_SHEET_COLUMNS = 256
export const MAX_WORKBOOK_CELLS = 200_000
const MAX_CELL_CHARS = 32_767
const MAX_SHEET_NAME_CHARS = 31
const FORBIDDEN_NAME_CHARACTER_RE = /[\\/?*[\]:\p{Cc}]/u
/** Excel keeps 15 digits; a longer whole number has already lost its last ones. */
const LONGEST_WHOLE_NUMBER = 1e15

export type CellInput =
  | { kind: 'blank' }
  | { kind: 'number'; value: number }
  | { kind: 'text'; value: string }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'formula'; source: string }

export type SheetInput = {
  name: string
  header: boolean
  rows: CellInput[][]
  columnCount: number
  /** Number format by 0-based column. */
  formats: Map<number, string>
}

export type WorkbookSheet = SheetInput & {
  titleRowCount: number
  headerRowIndex: number
  dateColumns: Set<number>
  filter: boolean
  explicitTotalRows: number | undefined
  columnWidths: Map<number, number>
  wrapColumns: Set<number>
  charts: ChartInput[]
  enhanced: boolean
}

export function columnLetters(index: number): string {
  let letters = ''
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters
  }
  return letters
}

export function columnIndex(letters: string): number {
  let index = 0
  for (const letter of letters.toUpperCase()) {
    index = index * 26 + letter.charCodeAt(0) - 64
  }
  return index - 1
}

export function cellName(row: number, column: number): string {
  return `${columnLetters(column)}${row + 1}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readCell(value: unknown, where: string): CellInput {
  if (value === null || value === undefined || value === '') {
    return { kind: 'blank' }
  }
  if (typeof value === 'boolean') {
    return { kind: 'boolean', value }
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new OfficeInputError(`${where} is not a finite number.`)
    }
    if (Number.isInteger(value) && Math.abs(value) >= LONGEST_WHOLE_NUMBER) {
      throw new OfficeInputError(
        `${where}: ${value} has more digits than Excel keeps. Send a long ID or card number as text, in quotes.`
      )
    }
    return { kind: 'number', value }
  }
  if (typeof value !== 'string') {
    throw new OfficeInputError(
      `${where} must be text, a number, true, false or null, not ${Array.isArray(value) ? 'a list' : 'an object'}.`
    )
  }
  if (value.length > MAX_CELL_CHARS) {
    throw new OfficeInputError(
      `${where} has ${value.length} characters; one Excel cell takes ${MAX_CELL_CHARS}.`
    )
  }
  if (value.startsWith("'=")) {
    return { kind: 'text', value: value.slice(1) }
  }
  return value.startsWith('=') && value.trim().length > 1
    ? { kind: 'formula', source: value }
    : { kind: 'text', value }
}

function readSheetName(raw: unknown, index: number, taken: Set<string>): string {
  const name = typeof raw === 'string' && raw.trim() ? raw.trim() : `Sheet${index + 1}`
  const problem =
    name.length > MAX_SHEET_NAME_CHARS
      ? `has ${name.length} characters; Excel allows ${MAX_SHEET_NAME_CHARS}`
      : FORBIDDEN_NAME_CHARACTER_RE.test(name)
        ? 'contains a character Excel does not allow in a sheet name: \\ / ? * [ ] :'
        : name.startsWith("'") || name.endsWith("'")
          ? 'may not start or end with an apostrophe'
          : name.toLowerCase() === 'history'
            ? 'is reserved by Excel'
            : taken.has(name.toLowerCase())
              ? 'is used twice; every sheet needs its own name'
              : null
  if (problem) {
    throw new OfficeInputError(`Sheet name "${name}" ${problem}.`)
  }
  taken.add(name.toLowerCase())
  return name
}

function resolveSheetColumn(sheet: WorkbookSheet, place: string): number {
  const byLetters = /^[A-Za-z]{1,3}$/.test(place) ? columnIndex(place) : -1
  if (byLetters >= 0 && byLetters < sheet.columnCount) {
    return byLetters
  }
  if (sheet.headerRowIndex < 0) {
    return -1
  }
  return (sheet.rows[sheet.headerRowIndex] ?? []).findIndex(
    (cell) => cell.kind === 'text' && cell.value.trim() === place
  )
}

function readFormats(raw: unknown, sheet: WorkbookSheet): void {
  if (raw === undefined || raw === null) {
    return
  }
  let entries: [unknown, unknown][]
  if (Array.isArray(raw)) {
    entries = raw.map((entry) => {
      if (!isRecord(entry)) {
        throw new OfficeInputError(
          `number_formats of sheet "${sheet.name}": each item must be an object such as {"column": "B", "format": "#,##0.00"}.`
        )
      }
      assertFormatItemKeys(entry, sheet.name)
      return [entry.column, entry.format]
    })
  } else if (isRecord(raw)) {
    entries = Object.entries(raw)
  } else {
    throw new OfficeInputError(
      `number_formats of sheet "${sheet.name}": must be a list such as [{"column": "B", "format": "#,##0.00"}].`
    )
  }
  for (const [column, format] of entries) {
    const place = typeof column === 'string' ? column.trim() : ''
    const index = resolveSheetColumn(sheet, place)
    if (index < 0) {
      throw new OfficeInputError(
        `number_formats of sheet "${sheet.name}": there is no column "${place}". Give the column letter or header name, for example {"column": "C", "format": "#,##0.00"}.`
      )
    }
    const parsed = parseNumberOrDateFormat(format)
    if (!parsed) {
      const shown = typeof format === 'string' ? format.trim() : ''
      throw new OfficeInputError(
        `number_formats of sheet "${sheet.name}": "${shown}" is not supported. Use for example 0, 0.00, #,##0, #,##0.00, 0%, 0.0%, \u00A5#,##0.00, yyyy-mm-dd, yyyy\u5e74m\u6708d\u65e5 or m/d.`
      )
    }
    sheet.formats.set(index, parsed.code)
    if (parsed.kind === 'date') { sheet.dateColumns.add(index) }
  }
}

function convertDateColumns(sheet: WorkbookSheet, date1904: boolean): void {
  for (let r = sheet.titleRowCount; r < sheet.rows.length; r += 1) {
    if (r === sheet.headerRowIndex) { continue }
    const row = sheet.rows[r]!
    for (const col of sheet.dateColumns) {
      const cell = row[col]
      if (cell?.kind !== 'text') { continue }
      const serial = parseDateTextToExcelSerial(cell.value, date1904)
      if (serial !== null) { row[col] = { kind: 'number', value: serial } }
    }
  }
}

/** `header` says whether the first row is one. The column names themselves are taken there too: many write them so. */
function readHeader(raw: unknown, rows: readonly unknown[], name: string): { rows: readonly unknown[]; header: boolean } {
  if (Array.isArray(raw)) {
    const isThereAlready = JSON.stringify(rows[0]) === JSON.stringify(raw)
    return { rows: isThereAlready ? rows : [raw, ...rows], header: true }
  }
  if (raw !== undefined && raw !== null && typeof raw !== 'boolean') {
    throw new OfficeInputError(`header of sheet "${name}": must be true, false or the list of column names.`)
  }
  return { rows, header: raw !== false }
}

export function readSheets(
  raw: unknown,
  options: { date1904?: boolean } = {}
): WorkbookSheet[] {
  const list = Array.isArray(raw) ? raw : isRecord(raw) && 'rows' in raw ? [raw] : null
  if (!list || list.length === 0) {
    throw new OfficeInputError(
      '"sheets" must be a list such as [{"name": "Sales", "rows": [["Shop", "Total"], ["North", 120]]}].'
    )
  }
  if (list.length > MAX_SHEETS) {
    throw new OfficeInputError(`${list.length} sheets are too many; one file takes ${MAX_SHEETS}.`)
  }
  const taken = new Set<string>()
  let cells = 0
  return list.map((entry, sheetIndex) => {
    if (!isRecord(entry) || !Array.isArray(entry.rows)) {
      throw new OfficeInputError(
        `Sheet ${sheetIndex + 1} needs "rows": a list of rows, and each row a list of cells.`
      )
    }
    const name = readSheetName(entry.name, sheetIndex, taken)
    assertAllowedKeys(entry, ALLOWED_SHEET_KEYS, `Sheet "${name}"`)
    const { rows: rawRows, header: hasHeader } = readHeader(entry.header, entry.rows, name)
    const titleLines = readTitleLines(entry.title, name)
    const titleRowCount = titleLines.length
    if (titleRowCount + rawRows.length > MAX_SHEET_ROWS) {
      throw new OfficeInputError(
        `Sheet "${name}" has ${titleRowCount + rawRows.length} rows; one sheet takes ${MAX_SHEET_ROWS}.`
      )
    }
    let columnCount = 0
    const bodyRows = rawRows.map((row, rowIndex) => {
      if (!Array.isArray(row)) {
        throw new OfficeInputError(
          `Sheet "${name}" row ${rowIndex + 1} must be a list of cells, for example ["North", 120].`
        )
      }
      if (row.length > MAX_SHEET_COLUMNS) {
        throw new OfficeInputError(
          `Sheet "${name}" row ${rowIndex + 1} has ${row.length} cells; one row takes ${MAX_SHEET_COLUMNS}.`
        )
      }
      cells += row.length
      columnCount = Math.max(columnCount, row.length)
      return row.map((value, column) =>
        readCell(value, `Sheet "${name}" cell ${cellName(titleRowCount + rowIndex, column)}`)
      )
    })
    cells += titleRowCount
    if (cells > MAX_WORKBOOK_CELLS) {
      throw new OfficeInputError(
        `The workbook has more than ${MAX_WORKBOOK_CELLS} cells. Split it into several files.`
      )
    }
    if (titleRowCount > 0 && columnCount === 0) {
      columnCount = 1
    }
    const titleRows: CellInput[][] = titleLines.map((line) => [{ kind: 'text', value: line }])
    const rows = titleRowCount > 0 ? [...titleRows, ...bodyRows] : bodyRows
    const header = hasHeader && bodyRows.length > 0
    const headerRowIndex = header ? titleRowCount : -1
    const filter = readFilterFlag(entry.filter, name, header, bodyRows.length)
    const explicitTotalRows = readTotalRows(
      entry.total_rows,
      name,
      bodyRows.length - (header ? 1 : 0)
    )
    const charts = readChartInputs(entry.charts, name)
    const sheet: WorkbookSheet = {
      name,
      header,
      titleRowCount,
      headerRowIndex,
      rows,
      columnCount,
      formats: new Map(),
      dateColumns: new Set(),
      filter,
      explicitTotalRows,
      columnWidths: new Map(),
      wrapColumns: new Set(),
      charts,
      enhanced: false
    }
    const resolveCol = (place: string): number => resolveSheetColumn(sheet, place)
    readFormats(entry.number_formats, sheet)
    sheet.columnWidths = readColumnWidths(entry.column_widths, name, resolveCol)
    sheet.wrapColumns = readWrapColumns(entry.wrap_columns, name, resolveCol)
    convertDateColumns(sheet, options.date1904 === true)
    sheet.enhanced =
      titleRowCount > 0 ||
      entry.filter !== undefined ||
      entry.total_rows !== undefined ||
      entry.column_widths !== undefined ||
      entry.wrap_columns !== undefined ||
      entry.charts !== undefined ||
      sheet.dateColumns.size > 0
    return sheet
  })
}
