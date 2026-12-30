// Operator, call, slice, comprehension-clause, and target-list expression parser for read-only Python.
import type { PyCompClause, PyExpr, PyKwarg, PySlice, PyTarget } from './pelago-direct-python-ast'
import { parseAtom, PyTokenCursor } from './pelago-direct-python-atom-parser'

export { PyTokenCursor }

export function parseTargetList(c: PyTokenCursor): PyTarget | null {
  const items: PyTarget[] = []
  const parseOne = (): PyTarget | null => {
    if (c.match('op', '(')) {
      const inner = parseTargetList(c)
      return inner && c.match('op', ')') ? inner : null
    }
    const id = c.expect('ident')?.value
    return id ? { kind: 'name', id } : null
  }
  const first = parseOne()
  if (!first) { return null }
  items.push(first)
  while (c.match('op', ',')) {
    if (c.peek().value === 'in' || c.peek().value === ')') { break }
    const next = parseOne()
    if (!next) { return null }
    items.push(next)
  }
  return items.length === 1 ? items[0]! : { kind: 'tuple', items }
}

export function parseTupleOrExpr(c: PyTokenCursor): PyExpr | null {
  const first = parseExpr(c)
  if (!first) { return null }
  if (!c.match('op', ',')) { return first }
  const items = [first]
  while (!['nl', 'eof', 'dedent'].includes(c.peek().kind) && ![';', ':', '=', ')', ']', '}'].includes(c.peek().value)) {
    const next = parseExpr(c)
    if (!next) { return null }
    items.push(next)
    if (!c.match('op', ',')) { break }
  }
  return { kind: 'tuple', items }
}

export function parseExpr(c: PyTokenCursor): PyExpr | null {
  if (c.match('ident', 'lambda')) {
    const params: string[] = []
    if (!c.match('op', ':')) {
      do {
        const p = c.expect('ident')?.value
        if (!p) { return null }
        params.push(p)
      } while (c.match('op', ','))
      if (!c.match('op', ':')) { return null }
    }
    const body = parseExpr(c)
    return body ? { kind: 'lambda', params, body } : null
  }
  const body = parseOr(c)
  if (!body) { return null }
  if (c.match('ident', 'if')) {
    const test = parseOr(c)
    if (!test || !c.match('ident', 'else')) { return null }
    const orelse = parseExpr(c)
    return orelse ? { kind: 'ifexpr', body, test, orelse } : null
  }
  return body
}

function parseOr(c: PyTokenCursor): PyExpr | null {
  const first = parseAnd(c)
  if (!first) { return null }
  const vals = [first]
  while (c.match('ident', 'or')) {
    const next = parseAnd(c)
    if (!next) { return null }
    vals.push(next)
  }
  return vals.length === 1 ? vals[0]! : { kind: 'boolop', op: 'or', values: vals }
}

function parseAnd(c: PyTokenCursor): PyExpr | null {
  const first = parseNot(c)
  if (!first) { return null }
  const vals = [first]
  while (c.match('ident', 'and')) {
    const next = parseNot(c)
    if (!next) { return null }
    vals.push(next)
  }
  return vals.length === 1 ? vals[0]! : { kind: 'boolop', op: 'and', values: vals }
}

function parseNot(c: PyTokenCursor): PyExpr | null {
  if (c.match('ident', 'not')) {
    const operand = parseNot(c)
    return operand ? { kind: 'unary', op: 'not', operand } : null
  }
  return parseCompare(c)
}

function parseBinLevel(c: PyTokenCursor, ops: readonly string[], lower: () => PyExpr | null): PyExpr | null {
  let left = lower()
  if (!left) { return null }
  while (c.peek().kind === 'op' && ops.includes(c.peek().value)) {
    const op = c.next().value
    const right = lower()
    if (!right) { return null }
    left = { kind: 'binop', op, left, right }
  }
  return left
}

const parseArith = (c: PyTokenCursor): PyExpr | null =>
  parseBinLevel(c, ['|'], () =>
    parseBinLevel(c, ['&'], () =>
      parseBinLevel(c, ['+', '-'], () => parseBinLevel(c, ['*', '/', '//', '%'], () => parseUnary(c)))
    )
  )

function parseCompare(c: PyTokenCursor): PyExpr | null {
  const left = parseArith(c)
  if (!left) { return null }
  const ops: string[] = []
  const comparators: PyExpr[] = []
  for (;;) {
    const t = c.peek()
    let op: string | null = null
    if (t.kind === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.value)) { op = c.next().value }
    else if (t.kind === 'ident' && t.value === 'in') { c.next(); op = 'in' }
    else if (t.kind === 'ident' && t.value === 'not' && c.peek(1).value === 'in') { c.next(); c.next(); op = 'not in' }
    else if (t.kind === 'ident' && t.value === 'is') { c.next(); op = c.match('ident', 'not') ? 'is not' : 'is' }
    if (!op) { break }
    const right = parseArith(c)
    if (!right) { return null }
    ops.push(op)
    comparators.push(right)
  }
  return ops.length === 0 ? left : { kind: 'compare', left, ops, comparators }
}

function parseUnary(c: PyTokenCursor): PyExpr | null {
  if (c.peek().kind === 'op' && (c.peek().value === '+' || c.peek().value === '-')) {
    const op = c.next().value
    const operand = parseUnary(c)
    return operand ? { kind: 'unary', op, operand } : null
  }
  const left = parsePostfix(c)
  if (!left) { return null }
  if (c.match('op', '**')) {
    const right = parseUnary(c)
    return right ? { kind: 'binop', op: '**', left, right } : null
  }
  return left
}

function parsePostfix(c: PyTokenCursor): PyExpr | null {
  let expr = parseAtom(c, { parseExpr, parseCompClauses })
  if (!expr) { return null }
  for (;;) {
    if (c.match('op', '.')) {
      const attr = c.expect('ident')?.value
      if (!attr) { return null }
      expr = { kind: 'attr', obj: expr, attr }
    } else if (c.match('op', '(')) {
      const call = parseCallArgs(c, expr)
      if (!call) { return null }
      expr = call
    } else if (c.match('op', '[')) {
      const idx = parseSubscriptIndex(c)
      if (!idx || !c.match('op', ']')) { return null }
      expr = { kind: 'subscript', obj: expr, index: idx }
    } else {
      break
    }
  }
  return expr
}

function parseCallArgs(c: PyTokenCursor, func: PyExpr): PyExpr | null {
  const args: PyExpr[] = []
  const kwargs: PyKwarg[] = []
  if (c.match('op', ')')) { return { kind: 'call', func, args, kwargs } }
  let sawKw = false
  for (;;) {
    if (c.peek().value === ')') { break }
    if (c.peek().kind === 'op' && (c.peek().value === '*' || c.peek().value === '**')) { return null }
    if (c.peek().kind === 'ident' && c.peek(1).kind === 'op' && c.peek(1).value === '=') {
      const name = c.next().value
      c.next()
      const value = parseExpr(c)
      if (!value) { return null }
      kwargs.push({ name, value })
      sawKw = true
    } else {
      if (sawKw) { return null }
      const arg = parseExpr(c)
      if (!arg) { return null }
      if (c.peek().kind === 'ident' && c.peek().value === 'for') {
        const clauses = parseCompClauses(c)
        if (!clauses) { return null }
        args.push({ kind: 'comp', style: 'gen', elt: arg, clauses })
      } else {
        args.push(arg)
      }
    }
    if (!c.match('op', ',')) { break }
  }
  return c.match('op', ')') ? { kind: 'call', func, args, kwargs } : null
}

function parseSubscriptIndex(c: PyTokenCursor): PyExpr | PySlice | null {
  let lower: PyExpr | undefined
  if (c.peek().value !== ':') {
    const e = parseExpr(c)
    if (!e) { return null }
    if (c.peek().value !== ':') { return e }
    lower = e
  }
  c.next()
  const upper = c.peek().value !== ':' && c.peek().value !== ']' ? parseExpr(c) : undefined
  if (upper === null) { return null }
  const step = c.match('op', ':') && c.peek().value !== ']' ? parseExpr(c) : undefined
  if (step === null) { return null }
  return { kind: 'slice', ...(lower ? { lower } : {}), ...(upper ? { upper } : {}), ...(step ? { step } : {}) }
}

function parseCompClauses(c: PyTokenCursor): PyCompClause[] | null {
  const clauses: PyCompClause[] = []
  while (c.match('ident', 'for')) {
    const target = parseTargetList(c)
    if (!target || !c.match('ident', 'in')) { return null }
    const iter = parseOr(c)
    if (!iter) { return null }
    const ifs: PyExpr[] = []
    while (c.match('ident', 'if')) {
      const cond = parseOr(c)
      if (!cond) { return null }
      ifs.push(cond)
    }
    clauses.push({ target, iter, ifs })
  }
  return clauses.length > 0 ? clauses : null
}
