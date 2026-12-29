// Reads the formulas a caller may write. The text can come from an untrusted table, so only a short list of
// functions gets through; everything that reaches outside the workbook is refused.
import { cellName, columnLetters } from './pelago-xlsx-cells'
import {
  INSTEAD,
  LAST_ROW,
  refuse,
  tokenize,
  type FormulaPlace,
  type FormulaRange,
  type Token
} from './pelago-xlsx-formula-tokens'

const MAX_FORMULA_CHARS = 8_000
const MAX_NESTING = 60

export type FormulaNode =
  | { kind: 'value'; value: number | string | boolean }
  | FormulaRange
  | { kind: 'negate' | 'plus' | 'percent'; operand: FormulaNode }
  | { kind: 'binary'; operator: string; left: FormulaNode; right: FormulaNode }
  | { kind: 'call'; name: FormulaFunctionName; args: FormulaNode[] }

/** `each` arguments take a range or a single value, `range` only a range, `one` only a single value. */
type ArgumentKind = 'each' | 'range' | 'one'
type Signature = {
  least: number
  most: number
  kind: (index: number) => ArgumentKind
  pairsFrom?: number
}

const aggregate: Signature = { least: 1, most: 255, kind: () => 'each' }
const FUNCTIONS = {
  SUM: aggregate,
  AVERAGE: aggregate,
  COUNT: aggregate,
  COUNTA: aggregate,
  MIN: aggregate,
  MAX: aggregate,
  AND: aggregate,
  OR: aggregate,
  NOT: { least: 1, most: 1, kind: () => 'one' },
  ROUND: { least: 2, most: 2, kind: () => 'one' },
  ABS: { least: 1, most: 1, kind: () => 'one' },
  WEEKDAY: { least: 1, most: 2, kind: () => 'one' },
  TEXT: { least: 2, most: 2, kind: () => 'one' },
  IF: { least: 2, most: 3, kind: () => 'one' },
  IFERROR: { least: 2, most: 2, kind: () => 'one' },
  SUMIF: { least: 2, most: 3, kind: (index) => (index === 1 ? 'one' : 'range') },
  SUMIFS: {
    least: 3,
    most: 255,
    pairsFrom: 1,
    kind: (index) => (index > 0 && index % 2 === 0 ? 'one' : 'range')
  },
  COUNTIF: { least: 2, most: 2, kind: (index) => (index === 1 ? 'one' : 'range') },
  COUNTIFS: {
    least: 2,
    most: 254,
    pairsFrom: 0,
    kind: (index) => (index % 2 === 1 ? 'one' : 'range')
  }
} satisfies Record<string, Signature>
export type FormulaFunctionName = keyof typeof FUNCTIONS

const FUNCTION_NAMES = Object.keys(FUNCTIONS).join(', ')

export function isSingleCell(range: FormulaRange): boolean {
  return range.top === range.bottom && range.left === range.right
}

function rangeName(range: FormulaRange): string {
  return range.bottom === LAST_ROW
    ? `${columnLetters(range.left)}:${columnLetters(range.right)}`
    : `${cellName(range.top, range.left)}:${cellName(range.bottom, range.right)}`
}

const BINARY_LEVELS: readonly (readonly string[])[] = [
  ['=', '<>', '<', '>', '<=', '>='],
  ['&'],
  ['+', '-'],
  ['*', '/'],
  ['^']
]

class FormulaParser {
  private at = 0
  private depth = 0

  constructor(
    private readonly tokens: readonly Token[],
    private readonly source: string,
    private readonly place: FormulaPlace
  ) {}

  parse(): FormulaNode {
    const node = this.single(this.binary(0))
    if (this.at < this.tokens.length) {
      this.fail(`"${this.tokens[this.at]!.text}" is not expected there.`)
    }
    return node
  }

  private fail(reason: string): never {
    refuse(this.place, this.source, reason)
  }

  private take(operator: string): boolean {
    const token = this.tokens[this.at]
    if (token?.type === 'operator' && token.text === operator) {
      this.at += 1
      return true
    }
    return false
  }

  /** Excel would silently use one cell of a wider range, so such a formula is refused. */
  private single(node: FormulaNode): FormulaNode {
    if (node.kind === 'range' && !isSingleCell(node)) {
      this.fail(
        `the range ${rangeName(node)} is used where one value is needed. Put it inside SUM, AVERAGE, COUNT, MIN or MAX, or calculate row by row in a column of its own.`
      )
    }
    return node
  }

  private binary(level: number): FormulaNode {
    const operators = BINARY_LEVELS[level]
    if (!operators) {
      return this.unary()
    }
    let left = this.binary(level + 1)
    for (;;) {
      const token = this.tokens[this.at]
      if (token?.type !== 'operator' || !operators.includes(token.text)) {
        return left
      }
      this.at += 1
      const right = this.binary(level + 1)
      left = {
        kind: 'binary',
        operator: token.text,
        left: this.single(left),
        right: this.single(right)
      }
    }
  }

  private unary(): FormulaNode {
    this.depth += 1
    if (this.depth > MAX_NESTING) {
      this.fail('it is nested too deeply.')
    }
    let node: FormulaNode
    if (this.take('-')) {
      node = { kind: 'negate', operand: this.single(this.unary()) }
    } else if (this.take('+')) {
      node = { kind: 'plus', operand: this.single(this.unary()) }
    } else {
      node = this.primary()
      while (this.take('%')) {
        node = { kind: 'percent', operand: this.single(node) }
      }
    }
    this.depth -= 1
    return node
  }

  private primary(): FormulaNode {
    const token = this.tokens[this.at]
    this.at += 1
    if (token?.type === 'number') {
      return { kind: 'value', value: Number(token.text) }
    }
    if (token?.type === 'string') {
      return { kind: 'value', value: token.text.slice(1, -1).replaceAll('""', '"') }
    }
    if (token?.type === 'range') {
      return token.range
    }
    if (token?.type === 'name') {
      return this.named(token.text)
    }
    if (token?.text === '(') {
      const inner = this.binary(0)
      if (!this.take(')')) {
        this.fail('a closing bracket is missing.')
      }
      return inner
    }
    return this.fail(token ? `"${token.text}" is not expected there.` : 'it is not complete.')
  }

  private named(name: string): FormulaNode {
    if (!this.take('(')) {
      return name === 'TRUE' || name === 'FALSE'
        ? { kind: 'value', value: name === 'TRUE' }
        : this.fail(`"${name}" is not a cell; put text in double quotes.`)
    }
    if (!Object.hasOwn(FUNCTIONS, name)) {
      this.fail(`the function ${name} is not available. Available: ${FUNCTION_NAMES}. ${INSTEAD}`)
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: checked with Object.hasOwn above.
    const known = name as FormulaFunctionName
    const signature: Signature = FUNCTIONS[known]
    const args: FormulaNode[] = []
    do {
      const node = this.binary(0)
      const kind = signature.kind(args.length)
      if (kind === 'range' && node.kind !== 'range') {
        this.fail(`argument ${args.length + 1} of ${name} must be a range such as A2:A9.`)
      }
      args.push(kind === 'one' ? this.single(node) : node)
    } while (this.take(','))
    if (!this.take(')')) {
      this.fail(`the closing bracket of ${name} is missing.`)
    }
    const { least, most, pairsFrom } = signature
    if (
      args.length < least ||
      args.length > most ||
      (pairsFrom !== undefined && (args.length - pairsFrom) % 2 !== 0)
    ) {
      this.fail(`${name} has the wrong number of arguments (${args.length}).`)
    }
    return { kind: 'call', name: known, args }
  }
}

/** Returns the formula as Excel stores it (without "="), rebuilt from the parts that were understood. */
export function parseFormula(
  source: string,
  place: FormulaPlace
): { text: string; node: FormulaNode } {
  if (source.length > MAX_FORMULA_CHARS) {
    refuse(place, source, `it is longer than ${MAX_FORMULA_CHARS} characters.`)
  }
  const tokens = tokenize(source, place)
  const node = new FormulaParser(tokens, source, place).parse()
  return { text: tokens.map((token) => token.text).join(''), node }
}

/** Parses a formula, returning `null` node instead of throwing when `tolerateErrors` is enabled. */
export function parseFormulaOrSkip(
  source: string,
  place: FormulaPlace,
  tolerateErrors: boolean
): { text: string; node: FormulaNode | null } {
  try {
    return parseFormula(source, place)
  } catch (error) {
    if (!tolerateErrors) {
      throw error
    }
    return { text: source.slice(1), node: null }
  }
}
