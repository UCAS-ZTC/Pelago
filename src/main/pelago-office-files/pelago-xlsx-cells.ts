// The model of a workbook to write, and the checks on what the caller sent.
import { OfficeInputError } from './pelago-office-xml'

export const MAX_SHEETS = 20
export const MAX_SHEET_ROWS = 20_000
export const MAX_SHEET_COLUMNS = 256
export const MAX_WORKBOOK_CELLS = 200_000
const MAX_CELL_CHARS = 32_767
const MAX_SHEET_NAME_CHARS = 31
const FORBIDDEN_NAME_CHARACTER_RE = /[\\/?*[\]:\p{Cc}]/u
const NUMBER_FORMAT_RE =
  /^(?:[$\u00A5\u20AC\u00A3])?(?:#,##0|0)(?:\.0{1,8})?%?(?:"[^"\\\p{Cc}]{1,8}")?$/u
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

function readFormats(raw: unknown, sheet: SheetInput): void {
  if (raw === undefined || raw === null) {
    return
  }
  const entries = Array.isArray(raw)
    ? raw.map((entry) => (isRecord(entry) ? [entry.column, entry.format] : [undefined, undefined]))
    : isRecord(raw)
      ? Object.entries(raw)
      : []
  for (const [column, format] of entries) {
    const place = typeof column === 'string' ? column.trim() : ''
    const byLetters = /^[A-Za-z]{1,3}$/.test(place) ? columnIndex(place) : -1
    const byHeader = sheet.header
      ? (sheet.rows[0] ?? []).findIndex(
          (cell) => cell.kind === 'text' && cell.value.trim() === place
        )
      : -1
    const index = byLetters >= 0 && byLetters < sheet.columnCount ? byLetters : byHeader
    if (index < 0) {
      throw new OfficeInputError(
        `number_formats of sheet "${sheet.name}": there is no column "${place}". Give the column letter, for example {"column": "C", "format": "#,##0.00"}.`
      )
    }
    const code = typeof format === 'string' ? format.trim().replaceAll('\uFFE5', '\u00A5') : ''
    if (!NUMBER_FORMAT_RE.test(code)) {
      throw new OfficeInputError(
        `number_formats of sheet "${sheet.name}": "${code}" is not supported. Use for example 0, 0.00, #,##0, #,##0.00, 0%, 0.0% or \u00A5#,##0.00.`
      )
    }
    sheet.formats.set(index, code)
  }
}

export function readSheets(raw: unknown): SheetInput[] {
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
    if (entry.rows.length > MAX_SHEET_ROWS) {
      throw new OfficeInputError(
        `Sheet "${name}" has ${entry.rows.length} rows; one sheet takes ${MAX_SHEET_ROWS}.`
      )
    }
    let columnCount = 0
    const rows = entry.rows.map((row, rowIndex) => {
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
        readCell(value, `Sheet "${name}" cell ${cellName(rowIndex, column)}`)
      )
    })
    if (cells > MAX_WORKBOOK_CELLS) {
      throw new OfficeInputError(
        `The workbook has more than ${MAX_WORKBOOK_CELLS} cells. Split it into several files.`
      )
    }
    const sheet: SheetInput = {
      name,
      header: entry.header !== false && rows.length > 0,
      rows,
      columnCount,
      formats: new Map()
    }
    readFormats(entry.number_formats, sheet)
    return sheet
  })
}
