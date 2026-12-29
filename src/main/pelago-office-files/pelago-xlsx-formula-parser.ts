// Parses Excel formulas against the safe catalog; anything reaching outside the workbook is refused.
import { cellName, columnLetters } from './pelago-xlsx-cells'
import {
  EVALUATED_FUNCTIONS,
  PASSTHROUGH_FUNCTIONS,
  refusalReasonForFunction,
  spillRefusal,
  stripXlfnPrefix,
  suggestClosestFunctions,
  toXmlFunctionName,
  type FormulaSignature
} from './pelago-xlsx-formula-catalog'
import {
  INSTEAD,
  LAST_COLUMN,
  LAST_ROW,
  refuse,
  tokenize,
  type FormulaPlace,
  type FormulaRange,
  type Token
} from './pelago-xlsx-formula-tokens'
import type { ExcelErrorCode } from './pelago-xlsx-values'

const MAX_FORMULA_CHARS = 8_000
const MAX_NESTING = 60

export type FormulaNode =
  | { kind: 'value'; value: number | string | boolean }
  | { kind: 'error'; code: ExcelErrorCode }
  | { kind: 'omitted' }
  | FormulaRange
  | { kind: 'negate' | 'plus' | 'percent'; operand: FormulaNode }
  | { kind: 'binary'; operator: string; left: FormulaNode; right: FormulaNode }
  | { kind: 'call'; name: string; passthrough?: boolean; args: FormulaNode[] }

export function isSingleCell(range: FormulaRange): boolean {
  return range.top === range.bottom && range.left === range.right
}

function rangeName(range: FormulaRange): string {
  if (range.bottom === LAST_ROW && range.top === 0) {
    return `${columnLetters(range.left)}:${columnLetters(range.right)}`
  }
  if (range.right === LAST_COLUMN && range.left === 0) {
    return `${range.top + 1}:${range.bottom + 1}`
  }
  return `${cellName(range.top, range.left)}:${cellName(range.bottom, range.right)}`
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
  /** The function whose argument is being read. */
  private parent: string | null = null

  constructor(
    private readonly tokens: Token[],
    private readonly source: string,
    private readonly place: FormulaPlace
  ) {}

  parse(): FormulaNode {
    const node = this.single(this.binary(0, false))
    if (this.at < this.tokens.length) {
      this.fail(`"${this.tokens[this.at]!.text}" is not expected there.`)
    }
    return node
  }

  private fail(reason: string): never {
    refuse(this.place, this.source, reason)
  }

  private isOperator(operator: string, offset = 0): boolean {
    const token = this.tokens[this.at + offset]
    return token?.type === 'operator' && token.text === operator
  }

  private take(operator: string): boolean {
    if (this.isOperator(operator)) {
      this.at += 1
      return true
    }
    return false
  }

  /** Excel would silently use one cell of a wider range, so such a formula is refused outside array args. */
  private single(node: FormulaNode): FormulaNode {
    if (node.kind === 'range' && !isSingleCell(node)) {
      this.fail(
        `the range ${rangeName(node)} is used where one value is needed. Put it inside SUM, AVERAGE, COUNT, MIN or MAX, or calculate row by row in a column of its own.`
      )
    }
    return node
  }

  private binary(level: number, allowRanges: boolean): FormulaNode {
    const operators = BINARY_LEVELS[level]
    if (!operators) {
      return this.unary(allowRanges)
    }
    let left = this.binary(level + 1, allowRanges)
    for (;;) {
      const token = this.tokens[this.at]
      if (token?.type !== 'operator' || !operators.includes(token.text)) {
        return left
      }
      this.at += 1
      const right = this.binary(level + 1, allowRanges)
      left = {
        kind: 'binary',
        operator: token.text,
        left: allowRanges ? left : this.single(left),
        right: allowRanges ? right : this.single(right)
      }
    }
  }

  private unary(allowRanges: boolean): FormulaNode {
    this.depth += 1
    if (this.depth > MAX_NESTING) {
      this.fail('it is nested too deeply.')
    }
    let node: FormulaNode
    if (this.take('-')) {
      const op = this.unary(allowRanges)
      node = { kind: 'negate', operand: allowRanges ? op : this.single(op) }
    } else if (this.take('+')) {
      const op = this.unary(allowRanges)
      node = { kind: 'plus', operand: allowRanges ? op : this.single(op) }
    } else {
      node = this.primary(allowRanges)
      while (this.take('%')) {
        node = { kind: 'percent', operand: allowRanges ? node : this.single(node) }
      }
    }
    this.depth -= 1
    return node
  }

  private primary(allowRanges: boolean): FormulaNode {
    const tokenIndex = this.at
    const token = this.tokens[tokenIndex]
    this.at += 1
    if (token?.type === 'number') {
      return { kind: 'value', value: Number(token.text) }
    }
    if (token?.type === 'string') {
      return { kind: 'value', value: token.text.slice(1, -1).replaceAll('""', '"') }
    }
    if (token?.type === 'error') {
      return { kind: 'error', code: token.code }
    }
    if (token?.type === 'range') {
      return token.range
    }
    if (token?.type === 'name') {
      return this.named(token, allowRanges)
    }
    if (token?.text === '(') {
      const inner = this.binary(0, allowRanges)
      if (!this.take(')')) {
        this.fail('a closing bracket is missing.')
      }
      return inner
    }
    return this.fail(token ? `"${token.text}" is not expected there.` : 'it is not complete.')
  }

  private named(token: Extract<Token, { type: 'name' }>, allowRanges: boolean): FormulaNode {
    const rawName = token.text
    if (!this.take('(')) {
      if (rawName === 'TRUE' || rawName === 'FALSE') {
        return { kind: 'value', value: rawName === 'TRUE' }
      }
      this.fail(`"${rawName}" is not a cell; put text in double quotes.`)
    }
    const base = stripXlfnPrefix(rawName)
    const blocked = refusalReasonForFunction(base, rawName)
    if (blocked) {
      this.fail(blocked)
    }
    const signature = Object.hasOwn(EVALUATED_FUNCTIONS, base) ? EVALUATED_FUNCTIONS[base] : undefined
    const isPassthrough = !signature && PASSTHROUGH_FUNCTIONS.has(base)
    if (!signature && !isPassthrough) {
      const closest = suggestClosestFunctions(base)
      const hint =
        closest.length > 0
          ? `Did you mean: ${closest.join(', ')}?`
          : 'Check the spelling; common Excel functions are supported.'
      this.fail(`the function ${rawName} is not available. ${hint} ${INSTEAD}`)
    }
    // Rewrite function name token to its canonical OOXML name (adding _xlfn. when required).
    token.text = toXmlFunctionName(base)
    const spill = spillRefusal(base, this.parent)
    if (spill) {
      this.fail(spill)
    }
    const outer = this.parent
    this.parent = base
    const call = this.parseCallArgs(base, signature, isPassthrough, allowRanges)
    this.parent = outer
    return call
  }

  private parseCallArgs(
    base: string,
    signature: FormulaSignature | undefined,
    isPassthrough: boolean,
    allowRanges: boolean
  ): FormulaNode {
    const args: FormulaNode[] = []
    if (!this.isOperator(')')) {
      do {
        if (this.isOperator(',') || this.isOperator(')')) {
          if (signature && signature.kind(args.length) === 'range') {
            this.fail(`argument ${args.length + 1} of ${base} must be a range such as A2:A9.`)
          }
          args.push({ kind: 'omitted' })
          continue
        }
        const kind = signature ? signature.kind(args.length) : 'array'
        const argAllowRanges = isPassthrough || kind === 'array' || (allowRanges && kind === 'one')
        const node = this.binary(0, argAllowRanges)
        const isRangeLike =
          node.kind === 'range' ||
          (node.kind === 'call' &&
            (node.name === 'INDEX' || node.name === 'CHOOSE' || node.passthrough === true))
        if (kind === 'range' && !isRangeLike) {
          this.fail(`argument ${args.length + 1} of ${base} must be a range such as A2:A9.`)
        }
        args.push(kind === 'one' && !argAllowRanges ? this.single(node) : node)
      } while (this.take(','))
    }
    if (!this.take(')')) {
      this.fail(`the closing bracket of ${base} is missing.`)
    }
    const least = signature?.least ?? 0
    const most = signature?.most ?? 255
    const pairsFrom = signature?.pairsFrom
    if (
      args.length < least ||
      args.length > most ||
      (pairsFrom !== undefined && (args.length - pairsFrom) % 2 !== 0)
    ) {
      this.fail(`${base} has the wrong number of arguments (${args.length}).`)
    }
    return { kind: 'call', name: base, ...(isPassthrough ? { passthrough: true } : {}), args }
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
