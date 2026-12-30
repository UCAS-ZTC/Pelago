// Shared-formula expansion and standalone A1 range / sqref shifting built on pelago-xlsx-ref-helpers.
import { columnIndex, columnLetters } from './pelago-xlsx-cells'
import {
  CELL_OR_RANGE_RE,
  COL_RANGE_RE,
  ERROR_LIT_RE,
  execAt,
  IDENT_RE,
  MAX_COL_0,
  MAX_ROW_1,
  NUMBER_LIT_RE,
  parseQuotedSheetPrefix,
  parseUnquotedSheetPrefix,
  PREV_IDENT_RE,
  ROW_RANGE_RE,
  shiftInterval1D,
  type RefShiftOp
} from './pelago-xlsx-ref-helpers'

const A1_SINGLE_OR_RANGE_RE =
  /^(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})(?::(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6}))?$/

/** Expands an Excel shared-formula master expression by `(deltaRow, deltaCol)` for unanchored coordinates. */
export function expandSharedFormula(masterFormula: string, deltaRow: number, deltaCol: number): string {
  if (deltaRow === 0 && deltaCol === 0) { return masterFormula }
  let out = ''
  let i = 0
  const len = masterFormula.length
  const move = (val: number, delta: number, anchored: boolean, min: number, max: number): number | null => {
    if (anchored) { return val }
    const next = val + delta
    return next < min || next > max ? null : next
  }
  while (i < len) {
    const ch = masterFormula[i]!
    if (ch === '"') {
      const start = i
      i += 1
      while (i < len) {
        if (masterFormula[i] === '"') { i += 1; if (masterFormula[i] === '"') { i += 1; continue } break }
        i += 1
      }
      out += masterFormula.slice(start, i)
      continue
    }
    if (ch === '#') {
      const err = execAt(ERROR_LIT_RE, masterFormula, i)
      if (err) { out += err[0]; i += err[0].length; continue }
    }
    if (ch === "'") {
      const q = parseQuotedSheetPrefix(masterFormula, i)
      if (q) { out += q.raw; i = q.end; continue }
      out += ch; i += 1; continue
    }
    const prev = i > 0 ? masterFormula[i - 1]! : ''
    if (i === 0 || !PREV_IDENT_RE.test(prev) || prev === '!') {
      const u = parseUnquotedSheetPrefix(masterFormula, i)
      if (u) { out += u.raw; i = u.end; continue }
      const colSpan = execAt(COL_RANGE_RE, masterFormula, i)
      if (colSpan) {
        const c1 = move(columnIndex(colSpan[2]!), deltaCol, Boolean(colSpan[1]), 0, MAX_COL_0)
        const c2 = move(columnIndex(colSpan[4]!), deltaCol, Boolean(colSpan[3]), 0, MAX_COL_0)
        out += c1 === null || c2 === null ? '#REF!' : `${colSpan[1]}${columnLetters(c1)}:${colSpan[3]}${columnLetters(c2)}`
        i += colSpan[0].length
        continue
      }
      const rowSpan = execAt(ROW_RANGE_RE, masterFormula, i)
      if (rowSpan) {
        const r1 = move(Number.parseInt(rowSpan[2]!, 10), deltaRow, Boolean(rowSpan[1]), 1, MAX_ROW_1)
        const r2 = move(Number.parseInt(rowSpan[4]!, 10), deltaRow, Boolean(rowSpan[3]), 1, MAX_ROW_1)
        out += r1 === null || r2 === null ? '#REF!' : `${rowSpan[1]}${r1}:${rowSpan[3]}${r2}`
        i += rowSpan[0].length
        continue
      }
      const cellSpan = execAt(CELL_OR_RANGE_RE, masterFormula, i)
      if (cellSpan) {
        const c1 = move(columnIndex(cellSpan[2]!), deltaCol, Boolean(cellSpan[1]), 0, MAX_COL_0)
        const r1 = move(Number.parseInt(cellSpan[4]!, 10), deltaRow, Boolean(cellSpan[3]), 1, MAX_ROW_1)
        if (cellSpan[6] !== undefined) {
          const c2 = move(columnIndex(cellSpan[6]), deltaCol, Boolean(cellSpan[5]), 0, MAX_COL_0)
          const r2 = move(Number.parseInt(cellSpan[8]!, 10), deltaRow, Boolean(cellSpan[7]), 1, MAX_ROW_1)
          out +=
            c1 === null || r1 === null || c2 === null || r2 === null
              ? '#REF!'
              : `${cellSpan[1]}${columnLetters(c1)}${cellSpan[3]}${r1}:${cellSpan[5]}${columnLetters(c2)}${cellSpan[7]}${r2}`
        } else {
          out += c1 === null || r1 === null ? '#REF!' : `${cellSpan[1]}${columnLetters(c1)}${cellSpan[3]}${r1}`
        }
        i += cellSpan[0].length
        continue
      }
      if ((ch >= '0' && ch <= '9') || ch === '.') {
        const num = execAt(NUMBER_LIT_RE, masterFormula, i)
        if (num) { out += num[0]; i += num[0].length; continue }
      }
      const ident = execAt(IDENT_RE, masterFormula, i)
      if (ident) { out += ident[0]; i += ident[0].length; continue }
    }
    out += ch
    i += 1
  }
  return out
}

/** Shifts a single A1 cell or A1:B5 range (no sheet prefix) for merges, filters, tables, hyperlinks, comments. */
export function shiftA1Range(
  rawRef: string,
  op: Exclude<RefShiftOp, { kind: 'rename_sheet' }>,
  options: { dropIfSingleCell?: boolean; forceExpandRange?: boolean } = {}
): { ref: string | null; changed: boolean; deleted: boolean } {
  const m = A1_SINGLE_OR_RANGE_RE.exec(rawRef.trim())
  if (!m) { return { ref: rawRef, changed: false, deleted: false } }
  const hasColon = m[6] !== undefined
  const c1 = columnIndex(m[2]!)
  const r1 = Number.parseInt(m[4]!, 10)
  const c2 = hasColon ? columnIndex(m[6]!) : c1
  const r2 = hasColon ? Number.parseInt(m[8]!, 10) : r1
  let loC = Math.min(c1, c2)
  let hiC = Math.max(c1, c2)
  let loR = Math.min(r1, r2)
  let hiR = Math.max(r1, r2)
  if (op.kind === 'insert_rows' || op.kind === 'delete_rows') {
    const res = shiftInterval1D(
      loR,
      hiR,
      hasColon || options.forceExpandRange === true,
      MAX_ROW_1,
      op.kind === 'insert_rows'
        ? { mode: 'insert', at: op.at, count: op.count, expandEnd: op.expandEndRow }
        : { mode: 'delete', sorted: op.rows }
    )
    if (res.deleted) { return { ref: null, changed: true, deleted: true } }
    loR = res.lo
    hiR = res.hi
  } else {
    const res = shiftInterval1D(
      loC,
      hiC,
      hasColon || options.forceExpandRange === true,
      MAX_COL_0,
      op.kind === 'insert_col'
        ? { mode: 'insert', at: op.at, count: 1, expandEnd: op.expandEndCol }
        : { mode: 'delete', sorted: [op.col] }
    )
    if (res.deleted) { return { ref: null, changed: true, deleted: true } }
    loC = res.lo
    hiC = res.hi
  }
  if (options.dropIfSingleCell && loR === hiR && loC === hiC) {
    return { ref: null, changed: true, deleted: true }
  }
  const next = hasColon
    ? `${m[1]}${columnLetters(loC)}${m[3]}${loR}:${m[5]}${columnLetters(hiC)}${m[7]}${hiR}`
    : `${m[1]}${columnLetters(loC)}${m[3]}${loR}`
  return { ref: next, changed: next !== rawRef.trim(), deleted: false }
}

/** Shifts a space-separated list of A1 ranges (`sqref` on conditionalFormatting / dataValidation). */
export function shiftSqrefList(
  sqref: string,
  op: Exclude<RefShiftOp, { kind: 'rename_sheet' }>
): { sqref: string | null; changed: boolean } {
  const parts = sqref.trim().split(/\s+/).filter(Boolean)
  const kept: string[] = []
  let changed = false
  for (const part of parts) {
    const shifted = shiftA1Range(part, op)
    if (shifted.changed) { changed = true }
    if (shifted.ref) { kept.push(shifted.ref) }
  }
  return { sqref: kept.length > 0 ? kept.join(' ') : null, changed }
}
