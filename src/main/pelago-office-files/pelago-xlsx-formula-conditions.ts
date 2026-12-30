// Conditional aggregate formulas: SUMIF, SUMIFS, COUNTIF, COUNTIFS, AVERAGEIF, AVERAGEIFS, MAXIFS, MINIFS.
import type { FormulaNode } from './pelago-xlsx-formula-parser'
import type { FormulaRange } from './pelago-xlsx-formula-tokens'
import {
  CannotEvaluate,
  ExcelError,
  readCondition,
  type CellValue,
  type Condition
} from './pelago-xlsx-values'

export type WorkbookAccess = {
  evaluate: (node: FormulaNode) => CellValue
  cell: (sheet: number, row: number, column: number) => CellValue
  resolveRange: (node: FormulaNode) => FormulaRange | null
  /** Rows and columns of the sheet that hold anything. */
  filledSize: (sheet: number) => [number, number]
  noteAdded: (value: CellValue, sheet: number, row: number, column: number) => void
}

const TARGET_FIRST_FUNCTIONS = new Set(['SUMIFS', 'AVERAGEIFS', 'MAXIFS', 'MINIFS'])
const TARGET_OPTIONAL_FUNCTIONS = new Set(['SUMIF', 'AVERAGEIF'])
const COUNT_ONLY_FUNCTIONS = new Set(['COUNTIF', 'COUNTIFS'])

export function isConditionalFunction(name: string): boolean {
  return TARGET_FIRST_FUNCTIONS.has(name) || TARGET_OPTIONAL_FUNCTIONS.has(name) || COUNT_ONLY_FUNCTIONS.has(name)
}

function asRange(node: FormulaNode | undefined, workbook: WorkbookAccess): FormulaRange {
  const resolved = node ? workbook.resolveRange(node) : null
  if (!resolved) {
    throw new CannotEvaluate()
  }
  return resolved
}

export function conditionalTotal(
  { name, args }: Extract<FormulaNode, { kind: 'call' }>,
  workbook: WorkbookAccess
): CellValue {
  const targetFirst = TARGET_FIRST_FUNCTIONS.has(name)
  const targetOptional = TARGET_OPTIONAL_FUNCTIONS.has(name)
  const first = targetFirst ? 1 : 0
  const last = targetOptional ? 2 : args.length
  const tests: { range: FormulaRange; holds: Condition }[] = []
  for (let index = first; index < last; index += 2) {
    tests.push({
      range: asRange(args[index], workbook),
      holds: readCondition(workbook.evaluate(args[index + 1]!))
    })
  }
  const shape = tests[0]!.range
  const height = shape.bottom - shape.top
  const width = shape.right - shape.left
  const isSameShape = (other: FormulaRange): boolean =>
    other.bottom - other.top === height && other.right - other.left === width
  const target = targetFirst
    ? asRange(args[0], workbook)
    : targetOptional
      ? asRange(args[2] && args[2].kind !== 'omitted' ? args[2] : args[0], workbook)
      : null
  if (
    !tests.every((test) => isSameShape(test.range)) ||
    (targetFirst && target && !isSameShape(target))
  ) {
    return new ExcelError('#VALUE!')
  }
  // SUMIF/AVERAGEIF operate on a block matching the tested range, anchored at the first cell of arg 3.
  const filled = [...tests.map((test) => test.range), ...(target ? [target] : [])].map((range) => {
    const [rows, columns] = workbook.filledSize(range.sheet)
    return [Math.min(height, rows - 1 - range.top), Math.min(width, columns - 1 - range.left)]
  })
  const lastRow = Math.max(...filled.map(([rows]) => rows!))
  const lastColumn = Math.max(...filled.map(([, columns]) => columns!))
  if (
    !target &&
    (lastRow < height || lastColumn < width) &&
    tests.every((test) => test.holds(null))
  ) {
    // This counts empty cells beyond the filled part, down to the end of the range.
    throw new CannotEvaluate()
  }
  let sum = 0
  let matchCount = 0
  let numericCount = 0
  let best: number | undefined
  const isAverage = name === 'AVERAGEIF' || name === 'AVERAGEIFS'
  const isMax = name === 'MAXIFS'
  const isMin = name === 'MINIFS'
  for (let row = 0; row <= lastRow; row += 1) {
    for (let column = 0; column <= lastColumn; column += 1) {
      const holds = tests.every(({ range, holds: test }) =>
        test(workbook.cell(range.sheet, range.top + row, range.left + column))
      )
      if (!holds) {
        continue
      }
      matchCount += 1
      if (!target) {
        continue
      }
      const place = [target.sheet, target.top + row, target.left + column] as const
      const value = workbook.cell(...place)
      if (value instanceof ExcelError) {
        return value
      }
      workbook.noteAdded(value, ...place)
      if (typeof value === 'number') {
        numericCount += 1
        sum += value
        if (isMax) {
          best = best === undefined ? value : Math.max(best, value)
        } else if (isMin) {
          best = best === undefined ? value : Math.min(best, value)
        }
      }
    }
  }
  if (!target) { return matchCount }
  if (isAverage) { return numericCount > 0 ? sum / numericCount : new ExcelError('#DIV/0!') }
  if (isMax || isMin) { return best ?? 0 }
  return sum
}
