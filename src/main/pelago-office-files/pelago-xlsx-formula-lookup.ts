// Evaluates Excel lookup functions (VLOOKUP, HLOOKUP, XLOOKUP, MATCH).
import type { FormulaNode } from './pelago-xlsx-formula-parser'
import type { FormulaRange } from './pelago-xlsx-formula-tokens'
import {
  CannotEvaluate,
  ExcelError,
  fifteenDigits,
  matchesWildcardPattern,
  toBoolean,
  toNumber,
  type CellValue
} from './pelago-xlsx-values'

export type LookupAccess = {
  evaluate: (node: FormulaNode) => CellValue
  cell: (sheet: number, row: number, column: number) => CellValue
  filledSize: (sheet: number) => [number, number]
  resolveRange: (node: FormulaNode) => FormulaRange | null
}

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) > 127) { return false }
  }
  return true
}

function sameTypeCompare(a: CellValue, b: CellValue): number | null {
  if (typeof a === 'number' && typeof b === 'number') {
    return fifteenDigits(a) - fifteenDigits(b)
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b)
  }
  if (typeof a === 'string' && typeof b === 'string') {
    const la = a.toLowerCase()
    const lb = b.toLowerCase()
    if (la === lb) { return 0 }
    if (!isAscii(la) || !isAscii(lb)) {
      throw new CannotEvaluate()
    }
    return la < lb ? -1 : 1
  }
  return null
}

function exactEqual(lookup: CellValue, candidate: CellValue, wildcards: boolean): boolean {
  if (candidate === null || candidate instanceof ExcelError) { return false }
  if (typeof lookup === 'number' && typeof candidate === 'number') {
    return fifteenDigits(lookup) === fifteenDigits(candidate)
  }
  if (typeof lookup === 'boolean' && typeof candidate === 'boolean') {
    return lookup === candidate
  }
  if (typeof lookup === 'string' && typeof candidate === 'string') {
    return wildcards
      ? matchesWildcardPattern(lookup, candidate)
      : lookup.toLowerCase() === candidate.toLowerCase()
  }
  return false
}

function vectorBounds(range: FormulaRange, ctx: LookupAccess): { count: number; vertical: boolean } | null {
  const height = range.bottom - range.top + 1
  const width = range.right - range.left + 1
  if (height > 1 && width > 1) { return null }
  const vertical = width === 1
  const [filledRows, filledCols] = ctx.filledSize(range.sheet)
  const count = vertical
    ? Math.max(0, Math.min(range.bottom, filledRows - 1) - range.top + 1)
    : Math.max(0, Math.min(range.right, filledCols - 1) - range.left + 1)
  return { count, vertical }
}

function readVector(range: FormulaRange, vertical: boolean, count: number, ctx: LookupAccess): CellValue[] {
  const out: CellValue[] = []
  for (let i = 0; i < count; i += 1) {
    out.push(
      vertical
        ? ctx.cell(range.sheet, range.top + i, range.left)
        : ctx.cell(range.sheet, range.top, range.left + i)
    )
  }
  return out
}

/** Finds 0-based index for classic approximate match (ascending if dir=1, descending if dir=-1). */
function findApproxIndex(items: readonly CellValue[], lookup: CellValue, dir: 1 | -1): number {
  let prev: CellValue | undefined
  let best = -1
  for (let i = 0; i < items.length; i += 1) {
    const val = items[i]!
    const cmp = sameTypeCompare(val, lookup)
    if (cmp === null) { continue }
    if (prev !== undefined) {
      const order = sameTypeCompare(prev, val)!
      if ((dir === 1 && order > 0) || (dir === -1 && order < 0)) {
        // Unsorted data triggers Excel's binary-search quirks; defer to Excel rather than risk mismatch.
        throw new CannotEvaluate()
      }
    }
    prev = val
    if (dir === 1 ? cmp <= 0 : cmp >= 0) {
      best = i
    }
  }
  return best
}

function evalVHLookup(args: readonly FormulaNode[], ctx: LookupAccess, horizontal: boolean): CellValue {
  const rawLookup = ctx.evaluate(args[0]!)
  if (rawLookup instanceof ExcelError) { return rawLookup }
  const lookup = rawLookup === null ? 0 : rawLookup
  const table = ctx.resolveRange(args[1]!)
  if (!table) { throw new CannotEvaluate() }
  const idxRaw = toNumber(ctx.evaluate(args[2]!))
  if (idxRaw instanceof ExcelError) { return idxRaw }
  const idx = Math.trunc(idxRaw)
  const crossLen = horizontal ? table.bottom - table.top + 1 : table.right - table.left + 1
  if (idx < 1) { return new ExcelError('#VALUE!') }
  if (idx > crossLen) { return new ExcelError('#REF!') }
  let approx = true
  if (args.length >= 4) {
    if (args[3]!.kind === 'omitted') {
      approx = false
    } else {
      const flag = toBoolean(ctx.evaluate(args[3]!))
      if (flag instanceof ExcelError) { return flag }
      approx = flag
    }
  }
  const [filledRows, filledCols] = ctx.filledSize(table.sheet)
  const scanLen = horizontal
    ? Math.max(0, Math.min(table.right, filledCols - 1) - table.left + 1)
    : Math.max(0, Math.min(table.bottom, filledRows - 1) - table.top + 1)
  const keys = readVector(table, !horizontal, scanLen, ctx)
  const hit = approx
    ? findApproxIndex(keys, lookup, 1)
    : keys.findIndex((candidate) => exactEqual(lookup, candidate, true))
  if (hit < 0) { return new ExcelError('#N/A') }
  return horizontal
    ? ctx.cell(table.sheet, table.top + idx - 1, table.left + hit)
    : ctx.cell(table.sheet, table.top + hit, table.left + idx - 1)
}

function evalXLookup(args: readonly FormulaNode[], ctx: LookupAccess): CellValue {
  const rawLookup = ctx.evaluate(args[0]!)
  if (rawLookup instanceof ExcelError) { return rawLookup }
  const lookup = rawLookup === null ? 0 : rawLookup
  const lookupRange = ctx.resolveRange(args[1]!)
  const returnRange = ctx.resolveRange(args[2]!)
  if (!lookupRange || !returnRange) { throw new CannotEvaluate() }
  const lHeight = lookupRange.bottom - lookupRange.top + 1
  const lWidth = lookupRange.right - lookupRange.left + 1
  if (lHeight > 1 && lWidth > 1) { return new ExcelError('#VALUE!') }
  const vertical = lWidth === 1
  const rHeight = returnRange.bottom - returnRange.top + 1
  const rWidth = returnRange.right - returnRange.left + 1
  if (vertical ? rHeight !== lHeight : rWidth !== lWidth) { return new ExcelError('#VALUE!') }
  if (vertical ? rWidth > 1 : rHeight > 1) { throw new CannotEvaluate() }
  const modeRaw =
    args.length >= 5 && args[4]!.kind !== 'omitted' ? toNumber(ctx.evaluate(args[4]!)) : 0
  const searchRaw =
    args.length >= 6 && args[5]!.kind !== 'omitted' ? toNumber(ctx.evaluate(args[5]!)) : 1
  if (modeRaw instanceof ExcelError) { return modeRaw }
  if (searchRaw instanceof ExcelError) { return searchRaw }
  const matchMode = Math.trunc(modeRaw)
  const searchMode = Math.trunc(searchRaw)
  if (![-1, 0, 1, 2].includes(matchMode) || ![-2, -1, 1, 2].includes(searchMode)) {
    return new ExcelError('#VALUE!')
  }
  const [filledRows, filledCols] = ctx.filledSize(lookupRange.sheet)
  const count = vertical
    ? Math.max(0, Math.min(lookupRange.bottom, filledRows - 1) - lookupRange.top + 1)
    : Math.max(0, Math.min(lookupRange.right, filledCols - 1) - lookupRange.left + 1)
  const items = readVector(lookupRange, vertical, count, ctx)
  const reverse = searchMode === -1 || searchMode === -2
  if (searchMode === 2 || searchMode === -2) {
    let prev: CellValue | undefined
    for (const val of items) {
      if (val === null || val instanceof ExcelError || typeof val !== typeof lookup) { continue }
      if (prev !== undefined) {
        const order = sameTypeCompare(prev, val)!
        if ((searchMode === 2 && order > 0) || (searchMode === -2 && order < 0)) {
          throw new CannotEvaluate()
        }
      }
      prev = val
    }
  }
  const indices = Array.from({ length: count }, (_, i) => (reverse ? count - 1 - i : i))
  let hit = -1
  if (matchMode === 0 || matchMode === 2) {
    for (const i of indices) {
      if (exactEqual(lookup, items[i]!, matchMode === 2)) { hit = i; break }
    }
  } else {
    let bestVal: CellValue | undefined
    for (const i of indices) {
      const val = items[i]!
      const cmp = sameTypeCompare(val, lookup)
      if (cmp === null) { continue }
      if (cmp === 0) { hit = i; break }
      if (matchMode === -1 && cmp < 0) {
        if (bestVal === undefined || sameTypeCompare(val, bestVal)! > 0) { bestVal = val; hit = i }
      } else if (matchMode === 1 && cmp > 0) {
        if (bestVal === undefined || sameTypeCompare(val, bestVal)! < 0) { bestVal = val; hit = i }
      }
    }
  }
  if (hit < 0) {
    return args.length >= 4 && args[3]!.kind !== 'omitted' ? ctx.evaluate(args[3]!) : new ExcelError('#N/A')
  }
  return vertical
    ? ctx.cell(returnRange.sheet, returnRange.top + hit, returnRange.left)
    : ctx.cell(returnRange.sheet, returnRange.top, returnRange.left + hit)
}

function evalMatch(args: readonly FormulaNode[], ctx: LookupAccess): CellValue {
  const rawLookup = ctx.evaluate(args[0]!)
  if (rawLookup instanceof ExcelError) { return rawLookup }
  const lookup = rawLookup === null ? 0 : rawLookup
  const range = ctx.resolveRange(args[1]!)
  if (!range) { throw new CannotEvaluate() }
  const bounds = vectorBounds(range, ctx)
  if (!bounds) { return new ExcelError('#N/A') }
  let matchType = 1
  if (args.length >= 3) {
    if (args[2]!.kind === 'omitted') {
      matchType = 0
    } else {
      const mt = toNumber(ctx.evaluate(args[2]!))
      if (mt instanceof ExcelError) { return mt }
      matchType = mt > 0 ? 1 : mt < 0 ? -1 : 0
    }
  }
  const items = readVector(range, bounds.vertical, bounds.count, ctx)
  const hit =
    matchType === 0
      ? items.findIndex((candidate) => exactEqual(lookup, candidate, true))
      : findApproxIndex(items, lookup, matchType === 1 ? 1 : -1)
  return hit < 0 ? new ExcelError('#N/A') : hit + 1
}

/** Evaluates VLOOKUP, HLOOKUP, XLOOKUP, and MATCH calls, or returns `undefined` if unhandled. */
export function evalLookupFormulaCall(
  name: string,
  args: readonly FormulaNode[],
  ctx: LookupAccess
): CellValue | undefined {
  switch (name) {
    case 'VLOOKUP':
      return evalVHLookup(args, ctx, false)
    case 'HLOOKUP':
      return evalVHLookup(args, ctx, true)
    case 'XLOOKUP':
      return evalXLookup(args, ctx)
    case 'MATCH':
      return evalMatch(args, ctx)
    default:
      return undefined
  }
}
