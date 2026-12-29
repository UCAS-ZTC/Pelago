// Splits a formula into the few parts a caller may use.
import { columnIndex } from './pelago-xlsx-cells'
import { OfficeInputError } from './pelago-office-xml'
import type { ExcelErrorCode } from './pelago-xlsx-values'

export const LAST_ROW = 1_048_575
export const LAST_COLUMN = 16_383
export const INSTEAD =
  'Work the value out yourself and write it as a number or as text; write a web address as plain text. To keep a text that starts with "=", put an apostrophe before it.'

export type FormulaRange = {
  kind: 'range'
  sheet: number
  top: number
  left: number
  bottom: number
  right: number
}

export type Token =
  | { type: 'number'; text: string }
  | { type: 'string'; text: string }
  | { type: 'error'; text: string; code: ExcelErrorCode }
  | { type: 'range'; text: string; range: FormulaRange }
  | { type: 'name'; text: string }
  | { type: 'operator'; text: string }

const SPACE_RE = /[ \t\r\n]+/y
const STRING_RE = /"(?:[^"]|"")*"/y
const ERROR_RE = /#(?:DIV\/0!|VALUE!|NUM!|REF!|NAME\?|N\/A|NULL!)/iy
const NUMBER_RE = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
const SHEET_RE = /(?:'((?:[^']|'')+)'|([\p{L}_][\p{L}\p{N}_.]*))!/uy
const COLUMNS_RE = /\$?([A-Za-z]{1,3}):\$?([A-Za-z]{1,3})(?![\w(!])/y
const ROWS_RE = /\$?(\d{1,7}):\$?(\d{1,7})(?![\w(!])/y
const CELLS_RE =
  /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?::(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7}))?(?![\w(!])/y
const NAME_RE = /[\p{L}_][\p{L}\p{N}_.]*/uy
const OPERATOR_RE = /<>|<=|>=|[-+*/^&=<>%(),]/y

function matchAt(pattern: RegExp, text: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at
  return pattern.exec(text)
}

export type FormulaPlace = { sheet: number; sheetNames: readonly string[]; cell: string }

export function refuse(place: FormulaPlace, source: string, reason: string): never {
  throw new OfficeInputError(
    `Formula in sheet "${place.sheetNames[place.sheet]}" cell ${place.cell} (${source.slice(0, 80)}) was refused: ${reason}`
  )
}

export function tokenize(source: string, place: FormulaPlace): Token[] {
  const tokens: Token[] = []
  let at = 1
  while (at < source.length) {
    const space = matchAt(SPACE_RE, source, at)
    if (space) {
      at += space[0].length
      continue
    }
    const text = matchAt(STRING_RE, source, at)
    if (text) {
      tokens.push({ type: 'string', text: text[0] })
      at += text[0].length
      continue
    }
    const errorLit = matchAt(ERROR_RE, source, at)
    if (errorLit) {
      const code = errorLit[0].toUpperCase() as ExcelErrorCode
      tokens.push({ type: 'error', text: code, code })
      at += errorLit[0].length
      continue
    }
    const sheet = matchAt(SHEET_RE, source, at)
    const from = at + (sheet?.[0].length ?? 0)
    const columns = matchAt(COLUMNS_RE, source, from)
    const rowSpan = columns ? null : matchAt(ROWS_RE, source, from)
    const cells = columns || rowSpan ? null : matchAt(CELLS_RE, source, from)
    if (columns || rowSpan || cells) {
      let sheetIndex = place.sheet
      if (sheet) {
        const name = sheet[1]?.replaceAll("''", "'") ?? sheet[2]!
        sheetIndex = place.sheetNames.findIndex(
          (known) => known.toLowerCase() === name.toLowerCase()
        )
        if (sheetIndex < 0) {
          refuse(
            place,
            source,
            `there is no sheet "${name}" in this workbook, and other files cannot be read.`
          )
        }
      }
      const range = columns
        ? columnRange(columns, sheetIndex)
        : rowSpan
          ? rowRange(rowSpan, sheetIndex)
          : cellRange(cells!, sheetIndex)
      if (range.right > LAST_COLUMN || range.top < 0 || range.bottom > LAST_ROW) {
        refuse(place, source, `${(columns ?? rowSpan ?? cells)![0]} lies outside an Excel sheet.`)
      }
      const prefix = sheet ? `'${place.sheetNames[sheetIndex]!.replaceAll("'", "''")}'!` : ''
      const written = (columns ?? rowSpan ?? cells)![0]
      tokens.push({ type: 'range', text: prefix + written.toUpperCase(), range })
      at = from + written.length
      continue
    }
    const number = matchAt(NUMBER_RE, source, at)
    if (number) {
      tokens.push({ type: 'number', text: number[0] })
      at += number[0].length
      continue
    }
    const name = sheet ? null : matchAt(NAME_RE, source, at)
    if (name) {
      tokens.push({ type: 'name', text: name[0].toUpperCase() })
      at += name[0].length
      continue
    }
    const operator = matchAt(OPERATOR_RE, source, at)
    if (!operator) {
      const character = String.fromCodePoint(source.codePointAt(at)!)
      refuse(
        place,
        source,
        character === '"'
          ? 'a quoted text is not closed.'
          : `"${character}" cannot be used here. Use cell references, numbers, + - * / ^ & % comparisons, quoted text and commas between arguments. ${INSTEAD}`
      )
    }
    tokens.push({ type: 'operator', text: operator[0] })
    at += operator[0].length
  }
  return tokens
}

function columnRange(match: RegExpExecArray, sheet: number): FormulaRange {
  const ends = [columnIndex(match[1]!), columnIndex(match[2]!)]
  return {
    kind: 'range',
    sheet,
    top: 0,
    bottom: LAST_ROW,
    left: Math.min(...ends),
    right: Math.max(...ends)
  }
}

function rowRange(match: RegExpExecArray, sheet: number): FormulaRange {
  const rows = [Number(match[1]) - 1, Number(match[2]) - 1]
  return {
    kind: 'range',
    sheet,
    top: Math.min(...rows),
    bottom: Math.max(...rows),
    left: 0,
    right: LAST_COLUMN
  }
}

function cellRange(match: RegExpExecArray, sheet: number): FormulaRange {
  const columns = [columnIndex(match[2]!), columnIndex(match[6] ?? match[2]!)]
  const rows = [Number(match[4]) - 1, Number(match[8] ?? match[4]) - 1]
  return {
    kind: 'range',
    sheet,
    top: Math.min(...rows),
    bottom: Math.max(...rows),
    left: Math.min(...columns),
    right: Math.max(...columns)
  }
}
