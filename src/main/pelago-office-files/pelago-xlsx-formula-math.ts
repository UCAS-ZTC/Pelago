// Evaluates Excel math & rounding functions with 15-digit precision and Excel-exact sign rules.
import type { FormulaNode } from './pelago-xlsx-formula-parser'
import { applyOperator } from './pelago-xlsx-operators'
import {
  ExcelError,
  fifteenDigits,
  roundDirected,
  roundHalfUp,
  toNumber,
  type CellValue
} from './pelago-xlsx-values'

export type MathAccess = {
  evaluate: (node: FormulaNode) => CellValue
  collectNumbers: (args: readonly FormulaNode[]) => number[] | ExcelError
}

function numArg(node: FormulaNode, ctx: MathAccess): number | ExcelError {
  return toNumber(ctx.evaluate(node))
}

function optNumArg(node: FormulaNode | undefined, fallback: number, ctx: MathAccess): number | ExcelError {
  if (!node || node.kind === 'omitted') {
    return fallback
  }
  return toNumber(ctx.evaluate(node))
}

function ceilingClassic(n: number, s: number): CellValue {
  if (s === 0 || n === 0) {
    return 0
  }
  if (n > 0 && s < 0) {
    return new ExcelError('#NUM!')
  }
  const q = fifteenDigits(fifteenDigits(n) / fifteenDigits(s))
  return fifteenDigits(Math.ceil(q) * s)
}

function floorClassic(n: number, s: number): CellValue {
  if (s === 0) {
    return new ExcelError('#DIV/0!')
  }
  if (n === 0) {
    return 0
  }
  if ((n > 0 && s < 0) || (n < 0 && s > 0)) {
    return new ExcelError('#NUM!')
  }
  const q = fifteenDigits(fifteenDigits(n) / fifteenDigits(s))
  return fifteenDigits(Math.floor(q) * s)
}

function ceilingMath(n: number, s: number, mode: number): CellValue {
  if (s === 0 || n === 0) {
    return 0
  }
  const step = Math.abs(fifteenDigits(s))
  const q = fifteenDigits(fifteenDigits(n) / step)
  if (n < 0 && mode !== 0) {
    return fifteenDigits(-Math.ceil(Math.abs(q)) * step)
  }
  return fifteenDigits(Math.ceil(q) * step)
}

function floorMath(n: number, s: number, mode: number): CellValue {
  if (s === 0 || n === 0) {
    return 0
  }
  const step = Math.abs(fifteenDigits(s))
  const q = fifteenDigits(fifteenDigits(n) / step)
  if (n < 0 && mode !== 0) {
    return fifteenDigits(-Math.floor(Math.abs(q)) * step)
  }
  return fifteenDigits(Math.floor(q) * step)
}

/** Evaluates math/rounding calls, or returns `undefined` if `name` is not handled here. */
export function evalMathFormulaCall(
  name: string,
  args: readonly FormulaNode[],
  ctx: MathAccess
): CellValue | undefined {
  switch (name) {
    case 'ABS': {
      const n = numArg(args[0]!, ctx)
      return n instanceof ExcelError ? n : Math.abs(n)
    }
    case 'ROUND':
    case 'ROUNDUP':
    case 'ROUNDDOWN': {
      const n = numArg(args[0]!, ctx)
      const d = numArg(args[1]!, ctx)
      if (n instanceof ExcelError) { return n }
      if (d instanceof ExcelError) { return d }
      if (name === 'ROUND') { return roundHalfUp(n, d) }
      return roundDirected(n, d, name === 'ROUNDUP' ? 'up' : 'down')
    }
    case 'INT': {
      const n = numArg(args[0]!, ctx)
      return n instanceof ExcelError ? n : Math.floor(fifteenDigits(n))
    }
    case 'TRUNC': {
      const n = numArg(args[0]!, ctx)
      const d = optNumArg(args[1], 0, ctx)
      if (n instanceof ExcelError) { return n }
      if (d instanceof ExcelError) { return d }
      return roundDirected(n, d, 'down')
    }
    case 'MOD': {
      const n = numArg(args[0]!, ctx)
      const d = numArg(args[1]!, ctx)
      if (n instanceof ExcelError) { return n }
      if (d instanceof ExcelError) { return d }
      if (d === 0) { return new ExcelError('#DIV/0!') }
      const fn = fifteenDigits(n)
      const fd = fifteenDigits(d)
      const q = Math.floor(fifteenDigits(fn / fd))
      const rem = fn - fd * q
      return Math.abs(rem) < Math.abs(fd) * 1e-14 ? 0 : fifteenDigits(rem)
    }
    case 'CEILING':
    case 'FLOOR': {
      const n = numArg(args[0]!, ctx)
      const s = numArg(args[1]!, ctx)
      if (n instanceof ExcelError) { return n }
      if (s instanceof ExcelError) { return s }
      return name === 'CEILING' ? ceilingClassic(n, s) : floorClassic(n, s)
    }
    case 'CEILING.MATH':
    case 'FLOOR.MATH': {
      const n = numArg(args[0]!, ctx)
      const s = optNumArg(args[1], 1, ctx)
      const mode = optNumArg(args[2], 0, ctx)
      if (n instanceof ExcelError) { return n }
      if (s instanceof ExcelError) { return s }
      if (mode instanceof ExcelError) { return mode }
      return name === 'CEILING.MATH' ? ceilingMath(n, s, mode) : floorMath(n, s, mode)
    }
    case 'POWER':
      return applyOperator('^', ctx.evaluate(args[0]!), ctx.evaluate(args[1]!))
    case 'SQRT': {
      const n = numArg(args[0]!, ctx)
      if (n instanceof ExcelError) { return n }
      return n < 0 ? new ExcelError('#NUM!') : Math.sqrt(n)
    }
    case 'PRODUCT': {
      const nums = ctx.collectNumbers(args)
      if (nums instanceof ExcelError) { return nums }
      if (nums.length === 0) { return 0 }
      const prod = nums.reduce((acc, val) => acc * val, 1)
      return Number.isFinite(prod) ? prod : new ExcelError('#NUM!')
    }
    case 'PI':
      return Math.PI
    case 'SIGN': {
      const n = numArg(args[0]!, ctx)
      if (n instanceof ExcelError) { return n }
      const f = fifteenDigits(n)
      return f > 0 ? 1 : f < 0 ? -1 : 0
    }
    case 'EXP': {
      const n = numArg(args[0]!, ctx)
      if (n instanceof ExcelError) { return n }
      const out = Math.exp(n)
      return Number.isFinite(out) ? out : new ExcelError('#NUM!')
    }
    case 'LN': {
      const n = numArg(args[0]!, ctx)
      if (n instanceof ExcelError) { return n }
      return n <= 0 ? new ExcelError('#NUM!') : Math.log(n)
    }
    case 'LOG': {
      const n = numArg(args[0]!, ctx)
      // Omitted 2nd arg with comma (`LOG(100,)`) is 0 in Excel -> #NUM!; 1-arg `LOG(100)` defaults to base 10.
      const base = args.length > 1 ? numArg(args[1]!, ctx) : 10
      if (n instanceof ExcelError) { return n }
      if (base instanceof ExcelError) { return base }
      if (n <= 0 || base <= 0) { return new ExcelError('#NUM!') }
      if (base === 1) { return new ExcelError('#DIV/0!') }
      return Math.log(n) / Math.log(base)
    }
    case 'LOG10': {
      const n = numArg(args[0]!, ctx)
      if (n instanceof ExcelError) { return n }
      return n <= 0 ? new ExcelError('#NUM!') : Math.log10(n)
    }
    default:
      return undefined
  }
}
