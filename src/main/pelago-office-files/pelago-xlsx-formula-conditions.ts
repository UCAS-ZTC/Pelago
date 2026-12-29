// SUMIF, SUMIFS, COUNTIF, COUNTIFS, and date-function delegates (WEEKDAY, TEXT).
import { evaluateDateFormulaCall } from './pelago-xlsx-dates'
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
  /** Rows and columns of the sheet that hold anything. */
  filledSize: (sheet: number) => [number, number]
  noteAdded: (value: CellValue, sheet: number, row: number, column: number) => void
}

function asRange(node: FormulaNode | undefined): FormulaRange {
  if (node?.kind !== 'range') {
    throw new CannotEvaluate()
  }
  return node
}

export function conditionalTotal(
  { name, args }: Extract<FormulaNode, { kind: 'call' }>,
  workbook: WorkbookAccess
): CellValue {
  if (name === 'WEEKDAY' || name === 'TEXT') {
    return evaluateDateFormulaCall(name, args.length, (idx) => workbook.evaluate(args[idx]!))
  }
  const first = name === 'SUMIFS' ? 1 : 0
  const last = name === 'SUMIF' ? 2 : args.length
  const tests: { range: FormulaRange; holds: Condition }[] = []
  for (let index = first; index < last; index += 2) {
    tests.push({
      range: asRange(args[index]),
      holds: readCondition(workbook.evaluate(args[index + 1]!))
    })
  }
  const shape = tests[0]!.range
  const height = shape.bottom - shape.top
  const width = shape.right - shape.left
  const isSameShape = (other: FormulaRange): boolean =>
    other.bottom - other.top === height && other.right - other.left === width
  const added =
    name === 'SUMIFS' ? asRange(args[0]) : name === 'SUMIF' ? asRange(args[2] ?? args[0]) : null
  if (
    !tests.every((test) => isSameShape(test.range)) ||
    (name === 'SUMIFS' && added && !isSameShape(added))
  ) {
    return new ExcelError('#VALUE!')
  }
  // SUMIF adds up a block as large as the tested one, from the first cell of its last argument.
  const filled = [...tests.map((test) => test.range), ...(added ? [added] : [])].map((range) => {
    const [rows, columns] = workbook.filledSize(range.sheet)
    return [Math.min(height, rows - 1 - range.top), Math.min(width, columns - 1 - range.left)]
  })
  const lastRow = Math.max(...filled.map(([rows]) => rows!))
  const lastColumn = Math.max(...filled.map(([, columns]) => columns!))
  if (
    !added &&
    (lastRow < height || lastColumn < width) &&
    tests.every((test) => test.holds(null))
  ) {
    // This counts empty cells beyond the filled part, down to the end of the range.
    throw new CannotEvaluate()
  }
  let result = 0
  for (let row = 0; row <= lastRow; row += 1) {
    for (let column = 0; column <= lastColumn; column += 1) {
      const holds = tests.every(({ range, holds: test }) =>
        test(workbook.cell(range.sheet, range.top + row, range.left + column))
      )
      if (holds && added) {
        const place = [added.sheet, added.top + row, added.left + column] as const
        const value = workbook.cell(...place)
        if (value instanceof ExcelError) {
          return value
        }
        workbook.noteAdded(value, ...place)
        result += typeof value === 'number' ? value : 0
      } else if (holds) {
        result += 1
      }
    }
  }
  return result
}
