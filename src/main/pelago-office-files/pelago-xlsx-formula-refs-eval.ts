// Evaluates Excel reference/selector functions (INDEX, CHOOSE, ROW, COLUMN, ROWS, COLUMNS).
import type { FormulaNode } from './pelago-xlsx-formula-parser'
import type { FormulaRange } from './pelago-xlsx-formula-tokens'
import { CannotEvaluate, ExcelError, toNumber, type CellValue } from './pelago-xlsx-values'

export type RefEvalAccess = {
  evaluate: (node: FormulaNode) => CellValue
  cell: (sheet: number, row: number, column: number) => CellValue
  resolveRange: (node: FormulaNode) => FormulaRange | null
  currentRow: number
  currentColumn: number
}

/** Resolves an INDEX or CHOOSE call to a FormulaRange when its result is a cell or sub-range. */
export function resolveLookupRange(
  name: 'INDEX' | 'CHOOSE',
  args: readonly FormulaNode[],
  ctx: RefEvalAccess
): FormulaRange | ExcelError | null {
  if (name === 'CHOOSE') {
    const idxRaw = toNumber(ctx.evaluate(args[0]!))
    if (idxRaw instanceof ExcelError) { return idxRaw }
    const idx = Math.trunc(idxRaw)
    if (idx < 1 || idx >= args.length) { return new ExcelError('#VALUE!') }
    return ctx.resolveRange(args[idx]!)
  }
  const range = ctx.resolveRange(args[0]!)
  if (!range) { return null }
  const height = range.bottom - range.top + 1
  const width = range.right - range.left + 1
  const rRaw = args[1]!.kind === 'omitted' ? 0 : toNumber(ctx.evaluate(args[1]!))
  if (rRaw instanceof ExcelError) { return rRaw }
  let rowNum = Math.trunc(rRaw)
  let colNum = 0
  if (args.length >= 3) {
    const cRaw = args[2]!.kind === 'omitted' ? 0 : toNumber(ctx.evaluate(args[2]!))
    if (cRaw instanceof ExcelError) { return cRaw }
    colNum = Math.trunc(cRaw)
  } else if (height === 1 && width > 1) {
    colNum = rowNum
    rowNum = 1
  } else if (width === 1) {
    colNum = 1
  }
  if (rowNum < 0 || colNum < 0) { return new ExcelError('#VALUE!') }
  if (rowNum > height || colNum > width) { return new ExcelError('#REF!') }
  return {
    kind: 'range',
    sheet: range.sheet,
    top: rowNum === 0 ? range.top : range.top + rowNum - 1,
    bottom: rowNum === 0 ? range.bottom : range.top + rowNum - 1,
    left: colNum === 0 ? range.left : range.left + colNum - 1,
    right: colNum === 0 ? range.right : range.left + colNum - 1
  }
}

/** Evaluates INDEX, CHOOSE, ROW, COLUMN, ROWS, COLUMNS, or returns `undefined` if unhandled. */
export function evalRefFormulaCall(
  name: string,
  args: readonly FormulaNode[],
  ctx: RefEvalAccess
): CellValue | undefined {
  switch (name) {
    case 'INDEX': {
      const target = resolveLookupRange('INDEX', args, ctx)
      if (!target) { throw new CannotEvaluate() }
      if (target instanceof ExcelError) { return target }
      if (target.top !== target.bottom || target.left !== target.right) {
        throw new CannotEvaluate()
      }
      return ctx.cell(target.sheet, target.top, target.left)
    }
    case 'CHOOSE': {
      const idxRaw = toNumber(ctx.evaluate(args[0]!))
      if (idxRaw instanceof ExcelError) { return idxRaw }
      const idx = Math.trunc(idxRaw)
      if (idx < 1 || idx >= args.length) { return new ExcelError('#VALUE!') }
      const chosen = args[idx]!
      const range = ctx.resolveRange(chosen)
      if (range && (range.top !== range.bottom || range.left !== range.right)) {
        throw new CannotEvaluate()
      }
      return ctx.evaluate(chosen)
    }
    case 'ROW': {
      if (args.length === 0) { return ctx.currentRow + 1 }
      const ref = ctx.resolveRange(args[0]!)
      if (!ref || ref.top !== ref.bottom) { throw new CannotEvaluate() }
      return ref.top + 1
    }
    case 'COLUMN': {
      if (args.length === 0) { return ctx.currentColumn + 1 }
      const ref = ctx.resolveRange(args[0]!)
      if (!ref || ref.left !== ref.right) { throw new CannotEvaluate() }
      return ref.left + 1
    }
    case 'ROWS': {
      const ref = ctx.resolveRange(args[0]!)
      if (!ref) { throw new CannotEvaluate() }
      return ref.bottom - ref.top + 1
    }
    case 'COLUMNS': {
      const ref = ctx.resolveRange(args[0]!)
      if (!ref) { throw new CannotEvaluate() }
      return ref.right - ref.left + 1
    }
    default:
      return undefined
  }
}
