// Formula, cell-range, and sqref reference shifter for XLSX row/column/sheet mutations.
import { columnIndex, columnLetters } from './pelago-xlsx-cells'
import {
  CELL_OR_RANGE_RE,
  COL_RANGE_RE,
  ERROR_LIT_RE,
  execAt,
  formatExcelSheetPrefix,
  IDENT_RE,
  MAX_COL_0,
  MAX_ROW_1,
  NUMBER_LIT_RE,
  parseQuotedSheetPrefix,
  parseUnquotedSheetPrefix,
  PREV_IDENT_RE,
  rewriteSheetPrefixOnRename,
  ROW_RANGE_RE,
  sheetMatchesOp,
  shiftInterval1D,
  type ParsedSheetPrefix,
  type RefShiftOp
} from './pelago-xlsx-ref-helpers'
import { expandSharedFormula, shiftA1Range, shiftSqrefList } from './pelago-xlsx-ref-ranges'

export { expandSharedFormula, formatExcelSheetPrefix, shiftA1Range, shiftSqrefList, type RefShiftOp }

export type RefShiftResult = {
  formula: string
  changed: boolean
  refError: boolean
}

function shiftRefBody(
  text: string,
  at: number,
  prefix: string,
  applies: boolean,
  op: RefShiftOp,
  allowRepeatPrefix: string | null
): { end: number; out: string; changed: boolean; refError: boolean } | null {
  const colSpan = execAt(COL_RANGE_RE, text, at)
  if (colSpan) {
    const c1 = columnIndex(colSpan[2]!)
    const c2 = columnIndex(colSpan[4]!)
    if (c1 <= MAX_COL_0 && c2 <= MAX_COL_0) {
      const end = at + colSpan[0].length
      if (!applies || op.kind === 'insert_rows' || op.kind === 'delete_rows' || op.kind === 'rename_sheet') {
        return { end, out: `${prefix}${colSpan[0]}`, changed: false, refError: false }
      }
      const rev = c1 > c2
      const res = shiftInterval1D(
        Math.min(c1, c2),
        Math.max(c1, c2),
        true,
        MAX_COL_0,
        op.kind === 'insert_col'
          ? { mode: 'insert', at: op.at, count: 1, expandEnd: op.expandEndCol }
          : { mode: 'delete', sorted: [op.col] }
      )
      if (res.deleted) { return { end, out: '#REF!', changed: true, refError: true } }
      const next = `${colSpan[1]}${columnLetters(rev ? res.hi : res.lo)}:${colSpan[3]}${columnLetters(rev ? res.lo : res.hi)}`
      return { end, out: `${prefix}${next}`, changed: next !== colSpan[0], refError: false }
    }
  }

  const rowSpan = execAt(ROW_RANGE_RE, text, at)
  if (rowSpan) {
    const r1 = Number.parseInt(rowSpan[2]!, 10)
    const r2 = Number.parseInt(rowSpan[4]!, 10)
    if (r1 >= 1 && r1 <= MAX_ROW_1 && r2 >= 1 && r2 <= MAX_ROW_1) {
      const end = at + rowSpan[0].length
      if (!applies || op.kind === 'insert_col' || op.kind === 'delete_col' || op.kind === 'rename_sheet') {
        return { end, out: `${prefix}${rowSpan[0]}`, changed: false, refError: false }
      }
      const rev = r1 > r2
      const res = shiftInterval1D(
        Math.min(r1, r2),
        Math.max(r1, r2),
        true,
        MAX_ROW_1,
        op.kind === 'insert_rows'
          ? { mode: 'insert', at: op.at, count: op.count, expandEnd: op.expandEndRow }
          : { mode: 'delete', sorted: op.rows }
      )
      if (res.deleted) { return { end, out: '#REF!', changed: true, refError: true } }
      const next = `${rowSpan[1]}${rev ? res.hi : res.lo}:${rowSpan[3]}${rev ? res.lo : res.hi}`
      return { end, out: `${prefix}${next}`, changed: next !== rowSpan[0], refError: false }
    }
  }

  const cellSpan = execAt(CELL_OR_RANGE_RE, text, at)
  if (!cellSpan) { return null }
  const c1 = columnIndex(cellSpan[2]!)
  const r1 = Number.parseInt(cellSpan[4]!, 10)
  if (c1 > MAX_COL_0 || r1 < 1 || r1 > MAX_ROW_1) { return null }
  let hasColon = cellSpan[6] !== undefined
  let c2Str = cellSpan[6]
  let c2Abs = cellSpan[5] ?? ''
  let r2Abs = cellSpan[7] ?? ''
  let r2Str = cellSpan[8]
  let end = at + cellSpan[0].length
  let repeatPfx = ''
  if (
    !hasColon &&
    allowRepeatPrefix &&
    text[end] === ':' &&
    text.slice(end + 1).toLowerCase().startsWith(allowRepeatPrefix.toLowerCase())
  ) {
    const afterPfx = end + 1 + allowRepeatPrefix.length
    const second = execAt(CELL_OR_RANGE_RE, text, afterPfx)
    if (second && !second[6]) {
      hasColon = true
      repeatPfx = text.slice(end + 1, afterPfx)
      c2Abs = second[1]!
      c2Str = second[2]!
      r2Abs = second[3]!
      r2Str = second[4]!
      end = afterPfx + second[0].length
    }
  }
  const c2 = hasColon ? columnIndex(c2Str!) : c1
  const r2 = hasColon ? Number.parseInt(r2Str!, 10) : r1
  if (c2 > MAX_COL_0 || r2 < 1 || r2 > MAX_ROW_1) { return null }
  const origBody = text.slice(at, end)
  if (!applies || op.kind === 'rename_sheet') {
    return { end, out: `${prefix}${origBody}`, changed: false, refError: false }
  }
  let nc1 = c1
  let nc2 = c2
  let nr1 = r1
  let nr2 = r2
  if (op.kind === 'insert_rows' || op.kind === 'delete_rows') {
    const rev = r1 > r2
    const res = shiftInterval1D(
      Math.min(r1, r2),
      Math.max(r1, r2),
      hasColon,
      MAX_ROW_1,
      op.kind === 'insert_rows'
        ? { mode: 'insert', at: op.at, count: op.count, expandEnd: op.expandEndRow }
        : { mode: 'delete', sorted: op.rows }
    )
    if (res.deleted) { return { end, out: '#REF!', changed: true, refError: true } }
    nr1 = rev ? res.hi : res.lo
    nr2 = rev ? res.lo : res.hi
  } else {
    const rev = c1 > c2
    const res = shiftInterval1D(
      Math.min(c1, c2),
      Math.max(c1, c2),
      hasColon,
      MAX_COL_0,
      op.kind === 'insert_col'
        ? { mode: 'insert', at: op.at, count: 1, expandEnd: op.expandEndCol }
        : { mode: 'delete', sorted: [op.col] }
    )
    if (res.deleted) { return { end, out: '#REF!', changed: true, refError: true } }
    nc1 = rev ? res.hi : res.lo
    nc2 = rev ? res.lo : res.hi
  }
  const firstPart = `${cellSpan[1]}${columnLetters(nc1)}${cellSpan[3]}${nr1}`
  const nextBody = hasColon
    ? `${firstPart}:${repeatPfx ? prefix : ''}${c2Abs}${columnLetters(nc2)}${r2Abs}${nr2}`
    : firstPart
  return { end, out: `${prefix}${nextBody}`, changed: nextBody !== origBody, refError: false }
}

function applySheetPrefixedRef(
  formula: string,
  parsed: ParsedSheetPrefix,
  currentSheet: string | null,
  op: RefShiftOp,
  sheetOrder?: readonly string[]
): { end: number; out: string; changed: boolean; refError: boolean } {
  const { nextPrefix, changed: pfxChanged } = rewriteSheetPrefixOnRename(parsed, op)
  const applies =
    !parsed.external &&
    op.kind !== 'rename_sheet' &&
    sheetMatchesOp(parsed.startName, parsed.endName, currentSheet, op.sheet, sheetOrder)
  const body = shiftRefBody(formula, parsed.end, nextPrefix, applies, op, parsed.raw)
  return body
    ? { end: body.end, out: body.out, changed: pfxChanged || body.changed, refError: body.refError }
    : { end: parsed.end, out: nextPrefix, changed: pfxChanged, refError: false }
}

/** Shifts all matching cell/range/column/row/sheet references in an Excel formula (without leading `=`). */
export function shiftFormulaReferences(
  formula: string,
  currentSheet: string | null,
  op: RefShiftOp,
  sheetOrder?: readonly string[]
): RefShiftResult {
  let out = ''
  let i = 0
  let changed = false
  let refError = false
  const len = formula.length

  while (i < len) {
    const ch = formula[i]!
    if (ch === '"') {
      const start = i
      i += 1
      while (i < len) {
        if (formula[i] === '"') { i += 1; if (formula[i] === '"') { i += 1; continue } break }
        i += 1
      }
      out += formula.slice(start, i)
      continue
    }
    if (ch === '#') {
      const err = execAt(ERROR_LIT_RE, formula, i)
      if (err) { out += err[0]; i += err[0].length; continue }
    }
    if (ch === '[') {
      let depth = 1
      const start = i
      i += 1
      while (i < len && depth > 0) {
        if (formula[i] === '[') { depth += 1 }
        else if (formula[i] === ']') { depth -= 1 }
        i += 1
      }
      const restSheet = parseUnquotedSheetPrefix(formula, i)
      if (restSheet) {
        i = restSheet.end
        const body = shiftRefBody(formula, i, '', false, op, null)
        if (body) { i = body.end }
      }
      out += formula.slice(start, i)
      continue
    }
    if (ch === "'") {
      const qSheet = parseQuotedSheetPrefix(formula, i)
      if (qSheet) {
        const res = applySheetPrefixedRef(formula, qSheet, currentSheet, op, sheetOrder)
        out += res.out
        if (res.changed) { changed = true }
        if (res.refError) { refError = true }
        i = res.end
        continue
      }
      out += ch
      i += 1
      continue
    }

    const prev = i > 0 ? formula[i - 1]! : ''
    if (i === 0 || !PREV_IDENT_RE.test(prev)) {
      const localApplies =
        op.kind !== 'rename_sheet' && sheetMatchesOp(null, null, currentSheet, op.sheet, sheetOrder)
      if (ch === '$' || (ch >= '1' && ch <= '9')) {
        const hit = shiftRefBody(formula, i, '', localApplies, op, null)
        if (hit) {
          out += hit.out
          if (hit.changed) { changed = true }
          if (hit.refError) { refError = true }
          i = hit.end
          continue
        }
      }
      if ((ch >= '0' && ch <= '9') || ch === '.') {
        const num = execAt(NUMBER_LIT_RE, formula, i)
        if (num) { out += num[0]; i += num[0].length; continue }
      }
      const uSheet = parseUnquotedSheetPrefix(formula, i)
      if (uSheet) {
        const res = applySheetPrefixedRef(formula, uSheet, currentSheet, op, sheetOrder)
        out += res.out
        if (res.changed) { changed = true }
        if (res.refError) { refError = true }
        i = res.end
        continue
      }
      if (ch !== '$') {
        const localHit = shiftRefBody(formula, i, '', localApplies, op, null)
        if (localHit) {
          out += localHit.out
          if (localHit.changed) { changed = true }
          if (localHit.refError) { refError = true }
          i = localHit.end
          continue
        }
      }
      const ident = execAt(IDENT_RE, formula, i)
      if (ident) { out += ident[0]; i += ident[0].length; continue }
    }
    out += ch
    i += 1
  }
  return { formula: out, changed, refError }
}
