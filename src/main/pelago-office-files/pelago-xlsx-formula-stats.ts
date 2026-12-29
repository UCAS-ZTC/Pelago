// Evaluates Excel statistical & array-product formulas (MEDIAN, LARGE/SMALL, RANK, STDEV/VAR, COUNTBLANK, SUMPRODUCT).
import type { FormulaNode } from './pelago-xlsx-formula-parser'
import { LAST_COLUMN, LAST_ROW, type FormulaRange } from './pelago-xlsx-formula-tokens'
import { applyOperator } from './pelago-xlsx-operators'
import { CannotEvaluate, ExcelError, fifteenDigits, toNumber, type CellValue } from './pelago-xlsx-values'

const MAX_SUMPRODUCT_CELLS = 200_000

export type StatsAccess = {
  evaluate: (node: FormulaNode) => CellValue
  cell: (sheet: number, row: number, column: number) => CellValue
  filledSize: (sheet: number) => [number, number]
  resolveRange: (node: FormulaNode) => FormulaRange | null
  cells: (range: FormulaRange, added?: boolean) => Generator<CellValue>
  collectNumbers: (args: readonly FormulaNode[]) => number[] | ExcelError
}

type Shape = { rows: number; cols: number; isFullCol?: boolean }

function inferShape(node: FormulaNode, ctx: StatsAccess): Shape | null | ExcelError {
  switch (node.kind) {
    case 'value':
    case 'error':
    case 'omitted':
      return null
    case 'range': {
      const rows = node.bottom - node.top + 1
      const cols = node.right - node.left + 1
      return rows === 1 && cols === 1
        ? null
        : { rows, cols, isFullCol: node.bottom === LAST_ROW && node.top === 0 }
    }
    case 'plus':
    case 'negate':
    case 'percent':
      return inferShape(node.operand, ctx)
    case 'binary': {
      const left = inferShape(node.left, ctx)
      if (left instanceof ExcelError) { return left }
      const right = inferShape(node.right, ctx)
      if (right instanceof ExcelError) { return right }
      if (!left) { return right }
      if (!right) { return left }
      if (left.rows === right.rows && left.cols === right.cols) {
        return { rows: left.rows, cols: left.cols, isFullCol: left.isFullCol || right.isFullCol }
      }
      throw new CannotEvaluate()
    }
    case 'call': {
      const resolved = ctx.resolveRange(node)
      if (resolved) {
        const rows = resolved.bottom - resolved.top + 1
        const cols = resolved.right - resolved.left + 1
        return rows === 1 && cols === 1 ? null : { rows, cols }
      }
      return null
    }
  }
}

function evalAt(node: FormulaNode, r: number, c: number, ctx: StatsAccess): CellValue {
  switch (node.kind) {
    case 'value':
      return node.value
    case 'error':
      return new ExcelError(node.code)
    case 'omitted':
      return null
    case 'range': {
      const isSingle = node.top === node.bottom && node.left === node.right
      return ctx.cell(node.sheet, isSingle ? node.top : node.top + r, isSingle ? node.left : node.left + c)
    }
    case 'plus':
      return evalAt(node.operand, r, c, ctx)
    case 'negate':
    case 'percent': {
      const n = toNumber(evalAt(node.operand, r, c, ctx))
      return n instanceof ExcelError ? n : node.kind === 'negate' ? -n : n / 100
    }
    case 'binary':
      return applyOperator(node.operator, evalAt(node.left, r, c, ctx), evalAt(node.right, r, c, ctx))
    case 'call': {
      const resolved = ctx.resolveRange(node)
      if (resolved) {
        const isSingle = resolved.top === resolved.bottom && resolved.left === resolved.right
        return ctx.cell(
          resolved.sheet,
          isSingle ? resolved.top : resolved.top + r,
          isSingle ? resolved.left : resolved.left + c
        )
      }
      return ctx.evaluate(node)
    }
  }
}

function evalSumProduct(args: readonly FormulaNode[], ctx: StatsAccess): CellValue {
  let target: Shape | null = null
  const argKinds: { node: FormulaNode; plainRange: FormulaRange | null }[] = []
  for (const arg of args) {
    const plainRange = ctx.resolveRange(arg)
    const shape = inferShape(arg, ctx)
    if (shape instanceof ExcelError) { return shape }
    if (shape) {
      if (!plainRange && (shape.rows > MAX_SUMPRODUCT_CELLS || shape.cols > LAST_COLUMN)) {
        throw new CannotEvaluate()
      }
      if (!target) {
        target = shape
      } else if (target.rows !== shape.rows || target.cols !== shape.cols) {
        return new ExcelError('#VALUE!')
      }
    } else if (target) {
      return new ExcelError('#VALUE!')
    }
    argKinds.push({ node: arg, plainRange })
  }
  if (!target) {
    let prod = 1
    for (const { node, plainRange } of argKinds) {
      const val = plainRange
        ? ctx.cell(plainRange.sheet, plainRange.top, plainRange.left)
        : ctx.evaluate(node)
      if (val instanceof ExcelError) { return val }
      prod *= typeof val === 'number' ? val : 0
    }
    return prod
  }
  let rows = target.rows
  let cols = target.cols
  if (target.isFullCol || rows === LAST_ROW + 1) {
    if (!argKinds.every((entry) => entry.plainRange !== null)) {
      throw new CannotEvaluate()
    }
    rows = Math.max(
      0,
      ...argKinds.map(({ plainRange }) => ctx.filledSize(plainRange!.sheet)[0] - plainRange!.top)
    )
  }
  if (cols === LAST_COLUMN + 1) {
    if (!argKinds.every((entry) => entry.plainRange !== null)) {
      throw new CannotEvaluate()
    }
    cols = Math.max(
      0,
      ...argKinds.map(({ plainRange }) => ctx.filledSize(plainRange!.sheet)[1] - plainRange!.left)
    )
  }
  if (rows * cols > MAX_SUMPRODUCT_CELLS) {
    throw new CannotEvaluate()
  }
  let total = 0
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      let prod = 1
      for (const { node, plainRange } of argKinds) {
        const val = plainRange
          ? ctx.cell(plainRange.sheet, plainRange.top + r, plainRange.left + c)
          : evalAt(node, r, c, ctx)
        if (val instanceof ExcelError) { return val }
        prod *= typeof val === 'number' ? val : 0
      }
      total += prod
    }
  }
  return total
}

function evalVariance(nums: readonly number[], isSample: boolean, isSqrt: boolean): CellValue {
  if (nums.length < (isSample ? 2 : 1)) {
    return new ExcelError('#DIV/0!')
  }
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length
  const ss = nums.reduce((acc, x) => acc + (x - mean) ** 2, 0)
  const variance = ss / (isSample ? nums.length - 1 : nums.length)
  return isSqrt ? Math.sqrt(variance) : variance
}

function evalRank(args: readonly FormulaNode[], ctx: StatsAccess): CellValue {
  const num = toNumber(ctx.evaluate(args[0]!))
  if (num instanceof ExcelError) { return num }
  const ref = ctx.resolveRange(args[1]!)
  if (!ref) { throw new CannotEvaluate() }
  const order = args.length > 2 && args[2]!.kind !== 'omitted' ? toNumber(ctx.evaluate(args[2]!)) : 0
  if (order instanceof ExcelError) { return order }
  const target = fifteenDigits(num)
  let found = false
  let better = 0
  for (const val of ctx.cells(ref)) {
    if (val instanceof ExcelError) { return val }
    if (typeof val !== 'number') { continue }
    const v = fifteenDigits(val)
    if (v === target) { found = true }
    else if (order === 0 ? v > target : v < target) { better += 1 }
  }
  return found ? better + 1 : new ExcelError('#N/A')
}

function evalCountBlank(rangeNode: FormulaNode, ctx: StatsAccess): CellValue {
  const range = ctx.resolveRange(rangeNode)
  if (!range) { throw new CannotEvaluate() }
  const totalCells = (range.bottom - range.top + 1) * (range.right - range.left + 1)
  const [filledRows, filledCols] = ctx.filledSize(range.sheet)
  const bottom = Math.min(range.bottom, filledRows - 1)
  const right = Math.min(range.right, filledCols - 1)
  let nonBlank = 0
  for (let r = range.top; r <= bottom; r += 1) {
    for (let c = range.left; c <= right; c += 1) {
      const val = ctx.cell(range.sheet, r, c)
      if (val !== null && val !== '') {
        nonBlank += 1
      }
    }
  }
  return totalCells - nonBlank
}

/** Evaluates statistical & SUMPRODUCT calls, or returns `undefined` if `name` is not handled here. */
export function evalStatsFormulaCall(
  name: string,
  args: readonly FormulaNode[],
  ctx: StatsAccess
): CellValue | undefined {
  switch (name) {
    case 'MEDIAN': {
      const nums = ctx.collectNumbers(args)
      if (nums instanceof ExcelError) { return nums }
      if (nums.length === 0) { return new ExcelError('#NUM!') }
      nums.sort((a, b) => a - b)
      const mid = Math.floor(nums.length / 2)
      return nums.length % 2 === 1 ? nums[mid]! : (nums[mid - 1]! + nums[mid]!) / 2
    }
    case 'LARGE':
    case 'SMALL': {
      const nums = ctx.collectNumbers([args[0]!])
      if (nums instanceof ExcelError) { return nums }
      const kRaw = toNumber(ctx.evaluate(args[1]!))
      if (kRaw instanceof ExcelError) { return kRaw }
      const kClean = fifteenDigits(kRaw)
      if (nums.length === 0 || kClean < 1 || kClean > nums.length) { return new ExcelError('#NUM!') }
      if (!Number.isInteger(kClean)) { throw new CannotEvaluate() }
      nums.sort((a, b) => (name === 'LARGE' ? b - a : a - b))
      return nums[kClean - 1]!
    }
    case 'RANK':
    case 'RANK.EQ':
      return evalRank(args, ctx)
    case 'SUMPRODUCT':
      return evalSumProduct(args, ctx)
    case 'COUNTBLANK':
      return evalCountBlank(args[0]!, ctx)
    case 'STDEV':
    case 'STDEV.S':
    case 'STDEV.P':
    case 'VAR':
    case 'VAR.S':
    case 'VAR.P': {
      const nums = ctx.collectNumbers(args)
      if (nums instanceof ExcelError) { return nums }
      const isSample = !name.endsWith('.P')
      const isSqrt = name.startsWith('STDEV')
      return evalVariance(nums, isSample, isSqrt)
    }
    default:
      return undefined
  }
}
