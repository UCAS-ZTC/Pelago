// Calculates workbook formulas so previews show numbers and reports reflect real totals.
import { cellName, type SheetInput } from './pelago-xlsx-cells'
import { dispatchFormulaCall } from './pelago-xlsx-formula-dispatch'
import { parseFormulaOrSkip, type FormulaNode } from './pelago-xlsx-formula-parser'
import { resolveLookupRange } from './pelago-xlsx-formula-refs-eval'
import type { FormulaRange } from './pelago-xlsx-formula-tokens'
import { applyOperator } from './pelago-xlsx-operators'
import { OfficeInputError } from './pelago-office-xml'
import {
  CannotEvaluate,
  ExcelError,
  fifteenDigits,
  isPlainNumberText,
  toBoolean,
  toNumber,
  type CellValue
} from './pelago-xlsx-values'

const MAX_CELL_VISITS = 10_000_000
const MAX_CALL_DEPTH = 200
const MAX_ROUNDS = 4
const MAX_RESULT_CHARS = 32_767

export type FormulaCell = {
  sheet: number
  row: number
  column: number
  text: string
  /** Undefined when only Excel can work it out. */
  value: Exclude<CellValue, null> | undefined
}

type Entry = FormulaCell & { node: FormulaNode | null; state: 'new' | 'busy' | 'done' }
type EvalOptions = { tolerateErrors?: boolean; cachedValues?: ReadonlyMap<string, Exclude<CellValue, null>> }

class ChainTooLong extends Error {}
class PropagatedExcelError {
  constructor(readonly error: ExcelError) {}
}

class WorkbookCalculator {
  readonly entries = new Map<string, Entry>()
  /** Columns with numbers sent as text inside a range that is added up. */
  readonly textNumbers = new Map<string, string>()
  private visits = 0
  private depth = 0
  private activeRow = 0
  private activeColumn = 0

  constructor(
    private readonly sheets: readonly SheetInput[],
    private readonly options: EvalOptions = {}
  ) {
    const sheetNames = sheets.map((sheet) => sheet.name)
    sheets.forEach((sheet, sheetIndex) =>
      sheet.rows.forEach((cells, row) =>
        cells.forEach((cell, column) => {
          const key = `${sheetIndex}:${row}:${column}`
          if (cell.kind !== 'formula' || options.cachedValues?.has(key)) {
            return
          }
          const place = { sheet: sheetIndex, sheetNames, cell: cellName(row, column) }
          const parsed = parseFormulaOrSkip(cell.source, place, options.tolerateErrors === true)
          this.entries.set(key, {
            ...parsed,
            sheet: sheetIndex,
            row,
            column,
            value: undefined,
            state: parsed.node ? 'new' : 'done'
          })
        })
      )
    )
  }

  /** A long chain of formulas is worked off in its own order: from the top, or else from the bottom. */
  calculateAll(): void {
    const order = [...this.entries.values()]
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      for (const entry of order) {
        try {
          this.calculate(entry)
        } catch (error) {
          if (!(error instanceof ChainTooLong)) {
            throw error
          }
        }
      }
      order.reverse()
    }
  }

  private calculate(entry: Entry): void {
    if (entry.state === 'busy') {
      if (this.options.tolerateErrors) { throw new CannotEvaluate() }
      throw new OfficeInputError(
        `Formula in sheet "${this.sheets[entry.sheet]!.name}" cell ${cellName(entry.row, entry.column)} (=${entry.text.slice(0, 80)}) refers to itself. Leave its own cell out of the range.`
      )
    }
    if (entry.state === 'done' || !entry.node) { return }
    if (this.depth >= MAX_CALL_DEPTH) { throw new ChainTooLong() }
    entry.state = 'busy'
    const prevRow = this.activeRow
    const prevCol = this.activeColumn
    this.activeRow = entry.row
    this.activeColumn = entry.column
    this.depth += 1
    try {
      entry.value = this.finalValue(this.evaluate(entry.node))
      entry.state = 'done'
    } catch (error) {
      entry.state = error instanceof ChainTooLong ? 'new' : 'done'
      if (!(error instanceof CannotEvaluate)) { throw error }
    } finally {
      this.depth -= 1
      this.activeRow = prevRow
      this.activeColumn = prevCol
    }
  }

  private finalValue(value: CellValue): FormulaCell['value'] {
    if (typeof value === 'number') {
      return Number.isFinite(value) ? fifteenDigits(value) : new ExcelError('#NUM!')
    }
    return typeof value === 'string' && value.length > MAX_RESULT_CHARS ? undefined : (value ?? 0)
  }

  private cell(sheet: number, row: number, column: number): CellValue {
    this.visits += 1
    if (this.visits > MAX_CELL_VISITS) { throw new CannotEvaluate() }
    const input = this.sheets[sheet]!.rows[row]?.[column]
    if (!input || input.kind === 'blank') { return null }
    if (input.kind !== 'formula') { return input.value }
    const key = `${sheet}:${row}:${column}`
    if (this.options.cachedValues?.has(key)) { return this.options.cachedValues.get(key)! }
    const entry = this.entries.get(key)
    if (!entry) { throw new CannotEvaluate() }
    this.calculate(entry)
    if (entry.value === undefined) { throw new CannotEvaluate() }
    return entry.value
  }

  private resolveRange(node: FormulaNode): FormulaRange | null {
    if (node.kind === 'range') { return node }
    if (node.kind === 'call' && (node.name === 'INDEX' || node.name === 'CHOOSE')) {
      const resolved = resolveLookupRange(node.name, node.args, {
        evaluate: (arg) => this.evaluate(arg),
        cell: (s, r, c) => this.cell(s, r, c),
        resolveRange: (arg) => this.resolveRange(arg),
        currentRow: this.activeRow,
        currentColumn: this.activeColumn
      })
      if (resolved instanceof ExcelError) { throw new PropagatedExcelError(resolved) }
      return resolved
    }
    return null
  }

  private evaluate(node: FormulaNode): CellValue {
    switch (node.kind) {
      case 'value':
        return node.value
      case 'error':
        return new ExcelError(node.code)
      case 'omitted':
        return null
      case 'range':
        return this.cell(node.sheet, node.top, node.left)
      case 'plus':
        return this.evaluate(node.operand)
      case 'negate':
      case 'percent': {
        const number = toNumber(this.evaluate(node.operand))
        return number instanceof ExcelError
          ? number
          : node.kind === 'negate'
            ? -number
            : number / 100
      }
      case 'binary':
        return applyOperator(node.operator, this.evaluate(node.left), this.evaluate(node.right))
      case 'call':
        try {
          return dispatchFormulaCall(node, {
            evaluate: (arg) => this.evaluate(arg),
            cell: (s, r, c) => this.cell(s, r, c),
            filledSize: (s) => [this.sheets[s]!.rows.length, this.sheets[s]!.columnCount],
            resolveRange: (arg) => this.resolveRange(arg),
            cells: (range, added) => this.cells(range, added),
            collectNumbers: (list) => this.collectNumbers(list),
            count: (name, list) => this.count(name, list),
            logical: (name, list) => this.logical(name, list),
            noteAdded: (val, s, r, c) => this.noteAdded(val, s, r, c),
            currentRow: this.activeRow,
            currentColumn: this.activeColumn
          })
        } catch (err) {
          if (err instanceof PropagatedExcelError) { return err.error }
          throw err
        }
    }
  }

  private noteAdded(value: CellValue, sheet: number, row: number, column: number): void {
    if (isPlainNumberText(value)) {
      this.textNumbers.set(`${sheet}:${column}`, cellName(row, column))
    }
  }

  /** Visits the cells of a range as far as the sheet is filled. */
  private *cells(range: FormulaRange, added = false): Generator<CellValue> {
    const sheet = this.sheets[range.sheet]!
    const bottom = Math.min(range.bottom, sheet.rows.length - 1)
    const right = Math.min(range.right, sheet.columnCount - 1)
    for (let row = range.top; row <= bottom; row += 1) {
      for (let column = range.left; column <= right; column += 1) {
        const value = this.cell(range.sheet, row, column)
        if (added) { this.noteAdded(value, range.sheet, row, column) }
        yield value
      }
    }
  }

  private collectNumbers(args: readonly FormulaNode[]): number[] | ExcelError {
    const numbers: number[] = []
    for (const arg of args) {
      const range = this.resolveRange(arg)
      if (range) {
        for (const value of this.cells(range, true)) {
          if (value instanceof ExcelError) { return value }
          if (typeof value === 'number') { numbers.push(value) }
        }
      } else {
        const number = toNumber(this.evaluate(arg))
        if (number instanceof ExcelError) { return number }
        numbers.push(number)
      }
    }
    return numbers
  }

  private count(name: 'COUNT' | 'COUNTA', args: readonly FormulaNode[]): number {
    let count = 0
    for (const arg of args) {
      const range = this.resolveRange(arg)
      if (range) {
        for (const value of this.cells(range)) {
          count += (name === 'COUNT' ? typeof value === 'number' : value !== null) ? 1 : 0
        }
      } else {
        const value = this.evaluate(arg)
        count += name === 'COUNTA' || typeof toNumber(value) === 'number' ? 1 : 0
      }
    }
    return count
  }

  private logical(name: 'AND' | 'OR' | 'XOR', args: readonly FormulaNode[]): CellValue {
    const tests: boolean[] = []
    for (const arg of args) {
      const range = this.resolveRange(arg)
      const values = range ? this.cells(range) : [this.evaluate(arg)]
      for (const value of values) {
        if (range && (value === null || typeof value === 'string')) { continue }
        const test = toBoolean(value)
        if (test instanceof ExcelError) { return test }
        tests.push(test)
      }
    }
    if (tests.length === 0) { return new ExcelError('#VALUE!') }
    if (name === 'AND') { return tests.every(Boolean) }
    if (name === 'OR') { return tests.some(Boolean) }
    return tests.filter(Boolean).length % 2 === 1
  }
}

export type CalculatedWorkbook = {
  cells: ReadonlyMap<string, FormulaCell>
  /** One example cell for each column where a number was sent as text and a formula leaves it out. */
  textNumbers: { sheet: string; cell: string }[]
}

export function calculateWorkbook(
  sheets: readonly SheetInput[],
  options?: EvalOptions
): CalculatedWorkbook {
  const calculator = new WorkbookCalculator(sheets, options)
  calculator.calculateAll()
  return {
    cells: calculator.entries,
    textNumbers: [...calculator.textNumbers].map(([key, cell]) => ({
      sheet: sheets[Number(key.split(':')[0])]!.name,
      cell
    }))
  }
}
