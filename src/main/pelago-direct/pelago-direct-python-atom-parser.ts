// Atom, bracket/comprehension, and f-string parser helpers for the restricted read-only Python subset.
import type { PyCompClause, PyExpr, PyFStrPart } from './pelago-direct-python-ast'
import { decodePyString, tokenizePython, type PyTok, type PyTokKind } from './pelago-direct-python-lexer'

const FSTR_SPEC_RE = /^[0-9,.%dfeg<>^+ -]*$/

export class PyTokenCursor {
  pos = 0
  constructor(readonly toks: readonly PyTok[], readonly depth: number) {}

  peek(offset = 0): PyTok { return this.toks[this.pos + offset] ?? { kind: 'eof', value: '' } }
  next(): PyTok { return this.toks[this.pos++] ?? { kind: 'eof', value: '' } }
  match(kind: PyTokKind, value?: string): boolean {
    const t = this.peek()
    if (t.kind !== kind || (value !== undefined && t.value !== value)) { return false }
    this.pos += 1
    return true
  }
  expect(kind: PyTokKind, value?: string): PyTok | null {
    const t = this.peek()
    if (t.kind !== kind || (value !== undefined && t.value !== value)) { return null }
    this.pos += 1
    return t
  }
}

export type AtomParseHooks = {
  parseExpr: (c: PyTokenCursor) => PyExpr | null
  parseCompClauses: (c: PyTokenCursor) => PyCompClause[] | null
}

function parseFString(c: PyTokenCursor, packed: string, hooks: AtomParseHooks): PyExpr | null {
  if (c.depth >= 16) { return null }
  const sep = packed.indexOf('\0')
  const isRaw = packed.slice(0, sep) === 'r'
  const raw = packed.slice(sep + 1)
  const parts: PyFStrPart[] = []
  let lit = ''
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '{' && raw[i + 1] === '{') { lit += '{'; i += 1; continue }
    if (raw[i] === '}' && raw[i + 1] === '}') { lit += '}'; i += 1; continue }
    if (raw[i] === '}') { return null }
    if (raw[i] !== '{') { lit += raw[i]!; continue }
    if (lit) {
      const dec = decodePyString(lit, isRaw)
      if (dec === null) { return null }
      parts.push({ kind: 'lit', value: dec })
      lit = ''
    }
    let depth = 1, quote = '', colon = -1, j = i + 1
    for (; j < raw.length && depth > 0; j += 1) {
      const ch = raw[j]!
      if (quote) { if (ch === '\\') { j += 1 } else if (ch === quote) { quote = '' } }
      else if (ch === "'" || ch === '"') { quote = ch }
      else if ('{(['.includes(ch)) { depth += 1 }
      else if ('})]'.includes(ch) && (depth -= 1) === 0 && ch !== '}') { return null }
      else if (ch === '!' && depth === 1 && raw[j + 1] !== '=') { return null }
      else if (ch === ':' && depth === 1 && colon === -1) { colon = j }
    }
    if (depth !== 0) { return null }
    const exprText = raw.slice(i + 1, colon === -1 ? j - 1 : colon).trim()
    const spec = colon === -1 ? '' : raw.slice(colon + 1, j - 1)
    if (!exprText || (spec && !FSTR_SPEC_RE.test(spec))) { return null }
    const innerToks = tokenizePython(exprText)
    if (!innerToks) { return null }
    const subCursor = new PyTokenCursor(innerToks, c.depth + 1)
    const expr = hooks.parseExpr(subCursor)
    if (!expr || (subCursor.peek().kind !== 'nl' && subCursor.peek().kind !== 'eof')) { return null }
    parts.push({ kind: 'expr', expr, spec })
    i = j - 1
  }
  if (lit) {
    const dec = decodePyString(lit, isRaw)
    if (dec === null) { return null }
    parts.push({ kind: 'lit', value: dec })
  }
  return { kind: 'fstr', parts }
}

function parseBracketAtom(c: PyTokenCursor, hooks: AtomParseHooks): PyExpr | null {
  if (c.match('op', '(')) {
    if (c.match('op', ')')) { return { kind: 'tuple', items: [] } }
    const first = hooks.parseExpr(c)
    if (!first) { return null }
    if (c.peek().kind === 'ident' && c.peek().value === 'for') {
      const clauses = hooks.parseCompClauses(c)
      return clauses && c.match('op', ')') ? { kind: 'comp', style: 'gen', elt: first, clauses } : null
    }
    if (!c.match('op', ',')) { return c.match('op', ')') ? first : null }
    const items = [first]
    while (c.peek().value !== ')') {
      const next = hooks.parseExpr(c)
      if (!next) { return null }
      items.push(next)
      if (!c.match('op', ',')) { break }
    }
    return c.match('op', ')') ? { kind: 'tuple', items } : null
  }
  if (c.match('op', '[')) {
    if (c.match('op', ']')) { return { kind: 'list', items: [] } }
    const first = hooks.parseExpr(c)
    if (!first) { return null }
    if (c.peek().kind === 'ident' && c.peek().value === 'for') {
      const clauses = hooks.parseCompClauses(c)
      return clauses && c.match('op', ']') ? { kind: 'comp', style: 'list', elt: first, clauses } : null
    }
    const items = [first]
    while (c.match('op', ',') && c.peek().value !== ']') {
      const next = hooks.parseExpr(c)
      if (!next) { return null }
      items.push(next)
    }
    return c.match('op', ']') ? { kind: 'list', items } : null
  }
  if (c.match('op', '{')) {
    if (c.match('op', '}')) { return { kind: 'dict', entries: [] } }
    const first = hooks.parseExpr(c)
    if (!first) { return null }
    if (c.match('op', ':')) {
      const val = hooks.parseExpr(c)
      if (!val) { return null }
      if (c.peek().kind === 'ident' && c.peek().value === 'for') {
        const clauses = hooks.parseCompClauses(c)
        return clauses && c.match('op', '}') ? { kind: 'dict_comp', key: first, value: val, clauses } : null
      }
      const entries = [{ key: first, value: val }]
      while (c.match('op', ',') && c.peek().value !== '}') {
        const k = hooks.parseExpr(c)
        if (!k || !c.match('op', ':')) { return null }
        const v = hooks.parseExpr(c)
        if (!v) { return null }
        entries.push({ key: k, value: v })
      }
      return c.match('op', '}') ? { kind: 'dict', entries } : null
    }
    if (c.peek().kind === 'ident' && c.peek().value === 'for') {
      const clauses = hooks.parseCompClauses(c)
      return clauses && c.match('op', '}') ? { kind: 'comp', style: 'set', elt: first, clauses } : null
    }
    const items = [first]
    while (c.match('op', ',') && c.peek().value !== '}') {
      const next = hooks.parseExpr(c)
      if (!next) { return null }
      items.push(next)
    }
    return c.match('op', '}') ? { kind: 'set', items } : null
  }
  return null
}

export function parseAtom(c: PyTokenCursor, hooks: AtomParseHooks): PyExpr | null {
  const t = c.peek()
  if (t.kind === 'num') { c.next(); return { kind: 'num', value: Number(t.value), raw: t.value } }
  if (t.kind === 'str') {
    let val = c.next().value
    while (c.peek().kind === 'str') { val += c.next().value }
    return { kind: 'str', value: val }
  }
  if (t.kind === 'bytes') { return { kind: 'bytes', value: c.next().value } }
  if (t.kind === 'fstr') { return parseFString(c, c.next().value, hooks) }
  if (t.kind === 'ident') {
    c.next()
    if (t.value === 'True') { return { kind: 'bool', value: true } }
    if (t.value === 'False') { return { kind: 'bool', value: false } }
    if (t.value === 'None') { return { kind: 'none' } }
    return { kind: 'name', id: t.value }
  }
  return parseBracketAtom(c, hooks)
}
