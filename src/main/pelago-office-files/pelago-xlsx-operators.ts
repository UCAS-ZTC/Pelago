// The operators and totals of a formula, with the results Excel gives.
import { compareValues, ExcelError, toNumber, toText, type CellValue } from './pelago-xlsx-values'

export function applyOperator(operator: string, left: CellValue, right: CellValue): CellValue {
  if (operator === '&') {
    const [first, second] = [toText(left), toText(right)]
    return first instanceof ExcelError
      ? first
      : second instanceof ExcelError
        ? second
        : first + second
  }
  if (!['+', '-', '*', '/', '^'].includes(operator)) {
    return compareValues(operator, left, right)
  }
  const [a, b] = [toNumber(left), toNumber(right)]
  if (a instanceof ExcelError) {
    return a
  }
  if (b instanceof ExcelError) {
    return b
  }
  switch (operator) {
    case '+':
    case '-': {
      const result = operator === '+' ? a + b : a - b
      // Excel shows 0 when only the rounding error of a subtraction is left.
      return Math.abs(result) < Math.abs(a) * 1e-15 ? 0 : result
    }
    case '*':
      return a * b
    case '/':
      return b === 0 ? new ExcelError('#DIV/0!') : a / b
    default:
      if (a === 0 && b <= 0) {
        return new ExcelError(b === 0 ? '#NUM!' : '#DIV/0!')
      }
      return Number.isFinite(a ** b) ? a ** b : new ExcelError('#NUM!')
  }
}

export function totalOf(
  name: 'SUM' | 'AVERAGE' | 'MIN' | 'MAX',
  numbers: readonly number[]
): CellValue {
  if (name === 'MIN' || name === 'MAX') {
    return numbers.reduce(
      (best, number) => (name === 'MIN' ? Math.min(best, number) : Math.max(best, number)),
      numbers[0] ?? 0
    )
  }
  const sum = numbers.reduce((all, number) => all + number, 0)
  if (name === 'SUM') {
    return sum
  }
  return numbers.length > 0 ? sum / numbers.length : new ExcelError('#DIV/0!')
}
