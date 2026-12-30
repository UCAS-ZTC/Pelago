// Low-level Excel A1 interval math, sheet-prefix parsers, and shared-formula expansion helpers.
import { columnIndex } from './pelago-xlsx-cells'
import { LAST_COLUMN, LAST_ROW } from './pelago-xlsx-formula-tokens'

export const MAX_ROW_1 = LAST_ROW + 1
export const MAX_COL_0 = LAST_COLUMN

export type RefShiftOp =
  | { kind: 'insert_rows'; sheet: string; at: number; count: number; expandEndRow?: number }
  | { kind: 'delete_rows'; sheet: string; rows: readonly number[] }
  | { kind: 'insert_col'; sheet: string; at: number; expandEndCol?: number }
  | { kind: 'delete_col'; sheet: string; col: number }
  | { kind: 'rename_sheet'; from: string; to: string }

export const ERROR_LIT_RE = /#(?:DIV\/0!|VALUE!|NUM!|REF!|NAME\?|N\/A|NULL!)/iy
export const NUMBER_LIT_RE = /(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
export const IDENT_RE = /[\p{L}_][\p{L}\p{N}_.]*/uy
export const COL_RANGE_RE = /(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\p{L}\p{N}_(![])/uy
export const ROW_RANGE_RE = /(\$?)([1-9]\d{0,6}):(\$?)([1-9]\d{0,6})(?![\p{L}\p{N}_(![])/uy
export const CELL_OR_RANGE_RE =
  /(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})(?::(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6}))?(?![\p{L}\p{N}_(![])/uy
export const PREV_IDENT_RE = /[\p{L}\p{N}_.$]/u

const SIMPLE_SHEET_NAME_RE = /^[\p{L}_][\p{L}\p{N}_.]*$/u
const CELL_LIKE_NAME_RE = /^[A-Za-z]{1,3}[1-9]\d{0,6}$/
const R1C1_LIKE_NAME_RE = /^[Rr]\d*[Cc]\d*$/

export function execAt(re: RegExp, text: string, index: number): RegExpExecArray | null {
  re.lastIndex = index
  return re.exec(text)
}

function needsSheetQuotes(name: string): boolean {
  if (!name || !SIMPLE_SHEET_NAME_RE.test(name)) { return true }
  const upper = name.toUpperCase()
  if (upper === 'TRUE' || upper === 'FALSE' || R1C1_LIKE_NAME_RE.test(name)) { return true }
  if (CELL_LIKE_NAME_RE.test(name)) {
    const colPart = /^[A-Za-z]+/.exec(name)![0]
    const rowPart = Number.parseInt(name.slice(colPart.length), 10)
    if (columnIndex(colPart) <= MAX_COL_0 && rowPart >= 1 && rowPart <= MAX_ROW_1) { return true }
  }
  return false
}

/** Formats a sheet prefix (`Sales!` or `'2026 Q4'!`) following Excel's exact quoting rules. */
export function formatExcelSheetPrefix(name: string): string {
  return needsSheetQuotes(name) ? `'${name.replaceAll("'", "''")}'!` : `${name}!`
}

export function formatSheetRangePrefix(startName: string, endName: string): string {
  const quote = needsSheetQuotes(startName) || needsSheetQuotes(endName)
  return quote
    ? `'${startName.replaceAll("'", "''")}:${endName.replaceAll("'", "''")}'!`
    : `${startName}:${endName}!`
}

export function shiftInterval1D(
  lo: number,
  hi: number,
  isRange: boolean,
  maxBound: number,
  op:
    | { mode: 'insert'; at: number; count: number; expandEnd?: number }
    | { mode: 'delete'; sorted: readonly number[] }
): { lo: number; hi: number; deleted: boolean } {
  if (op.mode === 'insert') {
    if (op.expandEnd !== undefined && isRange && hi === op.expandEnd && lo <= op.expandEnd) {
      return { lo, hi: Math.min(maxBound, hi + op.count), deleted: false }
    }
    if (lo >= op.at) {
      const nextLo = lo + op.count
      const nextHi = hi + op.count
      if (nextLo > maxBound || nextHi > maxBound) { return { lo, hi, deleted: true } }
      return { lo: nextLo, hi: nextHi, deleted: false }
    }
    if (hi >= op.at) {
      return { lo, hi: Math.min(maxBound, hi + op.count), deleted: false }
    }
    return { lo, hi, deleted: false }
  }
  let beforeLo = 0
  let upToHi = 0
  for (const d of op.sorted) {
    if (d < lo) { beforeLo += 1 }
    if (d <= hi) { upToHi += 1 }
  }
  if (upToHi - beforeLo >= hi - lo + 1) { return { lo, hi, deleted: true } }
  return { lo: lo - beforeLo, hi: hi - upToHi, deleted: false }
}

export function sheetMatchesOp(
  refSheet: string | null,
  refSheetEnd: string | null,
  currentSheet: string | null,
  targetSheet: string,
  sheetOrder?: readonly string[]
): boolean {
  const target = targetSheet.toLowerCase()
  if (refSheet === null) { return currentSheet !== null && currentSheet.toLowerCase() === target }
  if (refSheetEnd === null) { return refSheet.toLowerCase() === target }
  if (refSheet.toLowerCase() === target || refSheetEnd.toLowerCase() === target) { return true }
  if (!sheetOrder) { return false }
  const lowerOrder = sheetOrder.map((s) => s.toLowerCase())
  const i1 = lowerOrder.indexOf(refSheet.toLowerCase())
  const i2 = lowerOrder.indexOf(refSheetEnd.toLowerCase())
  const it = lowerOrder.indexOf(target)
  return i1 !== -1 && i2 !== -1 && it >= Math.min(i1, i2) && it <= Math.max(i1, i2)
}

export type ParsedSheetPrefix = {
  end: number
  raw: string
  external: boolean
  startName: string
  endName: string | null
}

export function parseQuotedSheetPrefix(text: string, at: number): ParsedSheetPrefix | null {
  if (text[at] !== "'") { return null }
  let i = at + 1
  let unescaped = ''
  while (i < text.length) {
    if (text[i] === "'") {
      if (text[i + 1] === "'") { unescaped += "'"; i += 2; continue }
      i += 1
      break
    }
    unescaped += text[i]!
    i += 1
  }
  if (text[i] !== '!') { return null }
  const end = i + 1
  const raw = text.slice(at, end)
  if (unescaped.includes('[') && unescaped.includes(']')) {
    return { end, raw, external: true, startName: unescaped, endName: null }
  }
  const colon = unescaped.indexOf(':')
  if (colon > 0 && colon < unescaped.length - 1) {
    return { end, raw, external: false, startName: unescaped.slice(0, colon), endName: unescaped.slice(colon + 1) }
  }
  return { end, raw, external: false, startName: unescaped, endName: null }
}

export function parseUnquotedSheetPrefix(text: string, at: number): ParsedSheetPrefix | null {
  const first = execAt(IDENT_RE, text, at)
  if (!first) { return null }
  let i = at + first[0].length
  let endName: string | null = null
  if (text[i] === ':') {
    const second = execAt(IDENT_RE, text, i + 1)
    if (second && text[i + 1 + second[0].length] === '!') {
      endName = second[0]
      i = i + 1 + second[0].length
    }
  }
  if (text[i] !== '!') { return null }
  return { end: i + 1, raw: text.slice(at, i + 1), external: false, startName: first[0], endName }
}

export function rewriteSheetPrefixOnRename(
  parsed: ParsedSheetPrefix,
  op: RefShiftOp
): { nextPrefix: string; changed: boolean } {
  if (parsed.external || op.kind !== 'rename_sheet') {
    return { nextPrefix: parsed.raw, changed: false }
  }
  const fromLow = op.from.toLowerCase()
  const s1 = parsed.startName.toLowerCase() === fromLow ? op.to : parsed.startName
  const s2 =
    parsed.endName !== null
      ? parsed.endName.toLowerCase() === fromLow
        ? op.to
        : parsed.endName
      : null
  if (s1 === parsed.startName && s2 === parsed.endName) {
    return { nextPrefix: parsed.raw, changed: false }
  }
  return {
    nextPrefix: s2 !== null ? formatSheetRangePrefix(s1, s2) : formatExcelSheetPrefix(s1),
    changed: true
  }
}
