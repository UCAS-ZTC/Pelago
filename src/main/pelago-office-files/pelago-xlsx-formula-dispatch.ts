// Dispatches parsed formula function calls across core logical/info helpers and domain evaluators.
import { conditionalTotal, isConditionalFunction } from './pelago-xlsx-formula-conditions'
import { evalDateFormulaCall } from './pelago-xlsx-formula-dates'
import { evalLookupFormulaCall } from './pelago-xlsx-formula-lookup'
import { evalMathFormulaCall } from './pelago-xlsx-formula-math'
import type { FormulaNode } from './pelago-xlsx-formula-parser'
import { evalRefFormulaCall } from './pelago-xlsx-formula-refs-eval'
import { evalStatsFormulaCall } from './pelago-xlsx-formula-stats'
import { evalTextFormulaCall } from './pelago-xlsx-formula-text'
import type { FormulaRange } from './pelago-xlsx-formula-tokens'
import { totalOf } from './pelago-xlsx-operators'
import { CannotEvaluate, compareValues, ExcelError, toBoolean, type CellValue } from './pelago-xlsx-values'

const EXCEL_ONLY_CORE = new Set(['RAND', 'TODAY', 'NOW'])

export type DispatchAccess = {
  evaluate: (node: FormulaNode) => CellValue
  cell: (sheet: number, row: number, column: number) => CellValue
  filledSize: (sheet: number) => [number, number]
  resolveRange: (node: FormulaNode) => FormulaRange | null
  cells: (range: FormulaRange, added?: boolean) => Generator<CellValue>
  collectNumbers: (args: readonly FormulaNode[]) => number[] | ExcelError
  count: (name: 'COUNT' | 'COUNTA', args: readonly FormulaNode[]) => number
  logical: (name: 'AND' | 'OR' | 'XOR', args: readonly FormulaNode[]) => CellValue
  noteAdded: (value: CellValue, sheet: number, row: number, column: number) => void
  currentRow: number
  currentColumn: number
}

type CallNode = Extract<FormulaNode, { kind: 'call' }>

function evalCoreLogicalAndInfo(node: CallNode, ctx: DispatchAccess): CellValue | undefined {
  const { name, args } = node
  const value = (index: number): CellValue => ctx.evaluate(args[index]!)
  switch (name) {
    case 'IF': {
      const test = toBoolean(value(0))
      return test instanceof ExcelError ? test : test ? value(1) : args.length > 2 ? value(2) : false
    }
    case 'IFS': {
      for (let i = 0; i < args.length; i += 2) {
        const test = toBoolean(value(i))
        if (test instanceof ExcelError) { return test }
        if (test) { return value(i + 1) }
      }
      return new ExcelError('#N/A')
    }
    case 'SWITCH': {
      const target = value(0)
      if (target instanceof ExcelError) { return target }
      for (let i = 1; i + 1 < args.length; i += 2) {
        const eq = compareValues('=', target, value(i))
        if (eq instanceof ExcelError) { return eq }
        if (eq) { return value(i + 1) }
      }
      return args.length % 2 === 0 ? value(args.length - 1) : new ExcelError('#N/A')
    }
    case 'IFERROR': {
      const first = value(0)
      return first instanceof ExcelError ? value(1) : first
    }
    case 'IFNA': {
      const first = value(0)
      return first instanceof ExcelError && first.code === '#N/A' ? value(1) : first
    }
    case 'NOT': {
      const test = toBoolean(value(0))
      return test instanceof ExcelError ? test : !test
    }
    case 'ISBLANK':
      return value(0) === null
    case 'ISNUMBER':
      return typeof value(0) === 'number'
    case 'ISTEXT':
      return typeof value(0) === 'string'
    case 'ISERROR':
      return value(0) instanceof ExcelError
    case 'ISNA': {
      const v = value(0)
      return v instanceof ExcelError && v.code === '#N/A'
    }
    case 'NA':
      return new ExcelError('#N/A')
    case 'AND':
    case 'OR':
    case 'XOR':
      return ctx.logical(name, args)
    case 'COUNT':
    case 'COUNTA':
      return ctx.count(name, args)
    case 'SUM':
    case 'AVERAGE':
    case 'MIN':
    case 'MAX': {
      const numbers = ctx.collectNumbers(args)
      return numbers instanceof ExcelError ? numbers : totalOf(name, numbers)
    }
    default:
      return undefined
  }
}

/** Evaluates a parsed function call node, throwing `CannotEvaluate` when deferred to Excel. */
export function dispatchFormulaCall(node: CallNode, ctx: DispatchAccess): CellValue {
  if (node.passthrough || EXCEL_ONLY_CORE.has(node.name)) {
    throw new CannotEvaluate()
  }
  const core = evalCoreLogicalAndInfo(node, ctx)
  if (core !== undefined) { return core }
  const { name, args } = node
  const math = evalMathFormulaCall(name, args, ctx)
  if (math !== undefined) { return math }
  const stats = evalStatsFormulaCall(name, args, ctx)
  if (stats !== undefined) { return stats }
  const lookup = evalLookupFormulaCall(name, args, ctx)
  if (lookup !== undefined) { return lookup }
  const ref = evalRefFormulaCall(name, args, ctx)
  if (ref !== undefined) { return ref }
  const text = evalTextFormulaCall(name, args, ctx)
  if (text !== undefined) { return text }
  const date = evalDateFormulaCall(name, args, ctx)
  if (date !== undefined) { return date }
  if (isConditionalFunction(name)) {
    return conditionalTotal(node, ctx)
  }
  throw new CannotEvaluate()
}
