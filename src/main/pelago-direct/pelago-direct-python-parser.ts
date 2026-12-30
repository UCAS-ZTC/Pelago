// Statement parser for the restricted read-only Python subset.
import type { PyExpr, PyImportItem, PyStmt, PyTarget, PyWithItem } from './pelago-direct-python-ast'
import { parseExpr, parseTargetList, parseTupleOrExpr, PyTokenCursor } from './pelago-direct-python-expr-parser'
import { tokenizePython } from './pelago-direct-python-lexer'

export type { PyCompClause, PyExpr, PyKwarg, PySlice, PyStmt, PyTarget } from './pelago-direct-python-ast'

const COMPOUND_KWS = new Set(['if', 'for', 'while', 'with', 'def'])
const BLOCKED_KWS = new Set([
  'del', 'global', 'nonlocal', 'try', 'except', 'finally', 'raise', 'class', 'yield', 'async', 'await'
])
const AUG_OPS = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '&=', '|='])

function exprToTarget(expr: PyExpr): PyTarget | null {
  if (expr.kind === 'name') { return { kind: 'name', id: expr.id } }
  if (expr.kind === 'tuple' || expr.kind === 'list') {
    const items: PyTarget[] = []
    for (const item of expr.items) {
      const t = exprToTarget(item)
      if (!t) { return null }
      items.push(t)
    }
    return { kind: 'tuple', items }
  }
  if (expr.kind === 'subscript' && expr.obj.kind === 'name' && expr.index.kind !== 'slice') {
    return { kind: 'subscript', base: expr.obj.id, index: expr.index }
  }
  return null
}

function parseDottedName(c: PyTokenCursor): string | null {
  let name = c.expect('ident')?.value
  if (!name) { return null }
  while (c.match('op', '.')) {
    const part = c.expect('ident')?.value
    if (!part) { return null }
    name += `.${part}`
  }
  return name
}

function parseImport(c: PyTokenCursor): PyStmt | null {
  c.next()
  const items: PyImportItem[] = []
  do {
    const name = parseDottedName(c)
    if (!name) { return null }
    let alias = name.split('.')[0]!
    if (c.match('ident', 'as')) {
      const a = c.expect('ident')?.value
      if (!a) { return null }
      alias = a
    }
    items.push({ name, alias })
  } while (c.match('op', ','))
  return { kind: 'import', items }
}

function parseFromImport(c: PyTokenCursor): PyStmt | null {
  c.next()
  const mod = parseDottedName(c)
  if (!mod || !c.match('ident', 'import')) { return null }
  const parens = c.match('op', '(')
  const items: PyImportItem[] = []
  do {
    if (parens && c.peek().value === ')') { break }
    const name = c.expect('ident')?.value
    if (!name) { return null }
    let alias = name
    if (c.match('ident', 'as')) {
      const a = c.expect('ident')?.value
      if (!a) { return null }
      alias = a
    }
    items.push({ name, alias })
  } while (c.match('op', ','))
  return (!parens || c.match('op', ')')) && items.length > 0 ? { kind: 'from_import', module: mod, items } : null
}

function parseSmallStmt(c: PyTokenCursor): PyStmt | null {
  const t = c.peek()
  if (t.kind === 'ident') {
    if (t.value === 'import') { return parseImport(c) }
    if (t.value === 'from') { return parseFromImport(c) }
    if (t.value === 'pass' || t.value === 'break' || t.value === 'continue') {
      c.next()
      return { kind: t.value as 'pass' | 'break' | 'continue' }
    }
    if (t.value === 'return') {
      c.next()
      if (c.peek().kind === 'nl' || c.peek().value === ';' || c.peek().kind === 'eof') { return { kind: 'return' } }
      const val = parseTupleOrExpr(c)
      return val ? { kind: 'return', value: val } : null
    }
    if (t.value === 'assert') {
      c.next()
      const test = parseExpr(c)
      if (!test) { return null }
      const msg = c.match('op', ',') ? parseExpr(c) : undefined
      return msg === null ? null : { kind: 'assert', test, ...(msg ? { msg } : {}) }
    }
    if (BLOCKED_KWS.has(t.value)) { return null }
  }
  const lhs = parseTupleOrExpr(c)
  if (!lhs) { return null }
  if (c.match('op', '=')) {
    const target = exprToTarget(lhs)
    const val = parseTupleOrExpr(c)
    return target && val ? { kind: 'assign', target, value: val } : null
  }
  if (c.peek().kind === 'op' && AUG_OPS.has(c.peek().value)) {
    const op = c.next().value
    if (lhs.kind !== 'name') { return null }
    const val = parseExpr(c)
    return val ? { kind: 'aug_assign', target: lhs.id, op, value: val } : null
  }
  return { kind: 'expr', value: lhs }
}

function parseSimpleStmts(c: PyTokenCursor): PyStmt[] | null {
  const out: PyStmt[] = []
  const first = parseSmallStmt(c)
  if (!first) { return null }
  out.push(first)
  while (c.match('op', ';')) {
    if (c.peek().kind === 'nl' || c.peek().kind === 'eof') { break }
    const more = parseSmallStmt(c)
    if (!more) { return null }
    out.push(more)
  }
  return c.match('nl') || c.peek().kind === 'eof' ? out : null
}

function parseSuite(c: PyTokenCursor): PyStmt[] | null {
  if (!c.match('op', ':')) { return null }
  if (!c.match('nl')) { return parseSimpleStmts(c) }
  if (!c.match('indent')) { return null }
  const stmts: PyStmt[] = []
  while (c.peek().kind !== 'dedent' && c.peek().kind !== 'eof') {
    while (c.match('nl')) { /* blank line */ }
    if (c.peek().kind === 'dedent' || c.peek().kind === 'eof') { break }
    const s = parseStmt(c)
    if (!s) { return null }
    stmts.push(...s)
  }
  return c.match('dedent') && stmts.length > 0 ? stmts : null
}

function parseElifElse(c: PyTokenCursor): PyStmt[] | null {
  if (c.match('ident', 'elif')) {
    const test = parseExpr(c)
    const body = test ? parseSuite(c) : null
    const orelse = test && body ? parseElifElse(c) : null
    return test && body && orelse ? [{ kind: 'if', test, body, orelse }] : null
  }
  return c.match('ident', 'else') ? parseSuite(c) : []
}

function parseCompound(c: PyTokenCursor): PyStmt | null {
  const kw = c.next().value
  if (kw === 'if') {
    const test = parseExpr(c)
    const body = test ? parseSuite(c) : null
    const orelse = test && body ? parseElifElse(c) : null
    return test && body && orelse ? { kind: 'if', test, body, orelse } : null
  }
  if (kw === 'for') {
    const target = parseTargetList(c)
    if (!target || !c.match('ident', 'in')) { return null }
    const iter = parseTupleOrExpr(c)
    const body = iter ? parseSuite(c) : null
    return iter && body ? { kind: 'for', target, iter, body } : null
  }
  if (kw === 'while') {
    const test = parseExpr(c)
    const body = test ? parseSuite(c) : null
    return test && body ? { kind: 'while', test, body } : null
  }
  if (kw === 'with') {
    const items: PyWithItem[] = []
    do {
      const context = parseExpr(c)
      if (!context) { return null }
      let varName: string | undefined
      if (c.match('ident', 'as')) {
        varName = c.expect('ident')?.value
        if (!varName) { return null }
      }
      items.push({ context, ...(varName ? { varName } : {}) })
    } while (c.match('op', ','))
    const body = parseSuite(c)
    return body ? { kind: 'with', items, body } : null
  }
  if (kw === 'def') {
    const name = c.expect('ident')?.value
    if (!name || !c.match('op', '(')) { return null }
    const params: string[] = []
    if (!c.match('op', ')')) {
      do {
        const p = c.expect('ident')?.value
        if (!p) { return null }
        params.push(p)
      } while (c.match('op', ','))
      if (!c.match('op', ')')) { return null }
    }
    const body = parseSuite(c)
    return body ? { kind: 'def', name, params, body } : null
  }
  return null
}

function parseStmt(c: PyTokenCursor): PyStmt[] | null {
  const t = c.peek()
  if (t.kind === 'ident' && COMPOUND_KWS.has(t.value)) {
    const s = parseCompound(c)
    return s ? [s] : null
  }
  return parseSimpleStmts(c)
}

/** Parses a restricted read-only Python script into an AST; returns null on any unrecognized syntax. */
export function parseReadOnlyPythonAst(source: string): PyStmt[] | null {
  const toks = tokenizePython(source)
  if (!toks || toks.length <= 1) { return null }
  const c = new PyTokenCursor(toks, 0)
  const body: PyStmt[] = []
  while (c.peek().kind !== 'eof') {
    while (c.match('nl')) { /* blank line */ }
    if (c.peek().kind === 'eof') { break }
    const stmts = parseStmt(c)
    if (!stmts) { return null }
    body.push(...stmts)
  }
  return body
}
