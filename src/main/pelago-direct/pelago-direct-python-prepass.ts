// AST pre-pass: assignment counting, reserved-name enforcement, recursion detection, and bounded-while verification.
import { PY_MAX_RANGE, PY_RESERVED_BINDINGS } from './pelago-direct-python-allowlist'
import type { PyExpr, PyStmt, PyTarget } from './pelago-direct-python-ast'
import type { ValInfo } from './pelago-direct-python-calls'

export function collectTargetNames(t: PyTarget, out: string[]): boolean {
  if (t.kind === 'name') {
    if (t.id.includes('__') || PY_RESERVED_BINDINGS.has(t.id)) { return false }
    out.push(t.id)
    return true
  }
  if (t.kind === 'tuple') { return t.items.every((it) => collectTargetNames(it, out)) }
  return !t.base.includes('__') && !PY_RESERVED_BINDINGS.has(t.base)
}

function recordExprCalls(e: PyExpr, curFn: string | null, fnCalls: Map<string, Set<string>>): void {
  const walk = (node: PyExpr): void => {
    if (node.kind === 'call') {
      if (node.func.kind === 'name' && curFn) {
        let s = fnCalls.get(curFn)
        if (!s) { s = new Set(); fnCalls.set(curFn, s) }
        s.add(node.func.id)
      }
      walk(node.func)
      node.args.forEach(walk)
      node.kwargs.forEach((k) => walk(k.value))
    } else if (node.kind === 'attr') { walk(node.obj) }
    else if (node.kind === 'subscript') {
      walk(node.obj)
      if (node.index.kind === 'slice') {
        if (node.index.lower) { walk(node.index.lower) }
        if (node.index.upper) { walk(node.index.upper) }
        if (node.index.step) { walk(node.index.step) }
      } else { walk(node.index) }
    } else if (node.kind === 'binop') { walk(node.left); walk(node.right) }
    else if (node.kind === 'unary') { walk(node.operand) }
    else if (node.kind === 'boolop') { node.values.forEach(walk) }
    else if (node.kind === 'compare') { walk(node.left); node.comparators.forEach(walk) }
    else if (node.kind === 'ifexpr') { walk(node.body); walk(node.test); walk(node.orelse) }
    else if (node.kind === 'lambda') { walk(node.body) }
    else if (node.kind === 'list' || node.kind === 'tuple' || node.kind === 'set') { node.items.forEach(walk) }
    else if (node.kind === 'dict') { node.entries.forEach((en) => { walk(en.key); walk(en.value) }) }
    else if (node.kind === 'fstr') { node.parts.forEach((p) => { if (p.kind === 'expr') { walk(p.expr) } }) }
    else if (node.kind === 'comp') {
      walk(node.elt)
      node.clauses.forEach((c) => { walk(c.iter); c.ifs.forEach(walk) })
    } else if (node.kind === 'dict_comp') {
      walk(node.key); walk(node.value)
      node.clauses.forEach((c) => { walk(c.iter); c.ifs.forEach(walk) })
    }
  }
  walk(e)
}

/** Whether these statements, at any depth, give the name another value. */
export function rebindsName(stmts: readonly PyStmt[], name: string): boolean {
  const binds = (t: PyTarget): boolean =>
    t.kind === 'name' ? t.id === name : t.kind === 'tuple' && t.items.some(binds)
  return stmts.some((st) => {
    if (st.kind === 'assign') { return binds(st.target) }
    if (st.kind === 'aug_assign') { return st.target === name }
    if (st.kind === 'if') { return rebindsName(st.body, name) || rebindsName(st.orelse, name) }
    if (st.kind === 'for') { return binds(st.target) || rebindsName(st.body, name) }
    if (st.kind === 'while') { return rebindsName(st.body, name) }
    if (st.kind === 'with') {
      return st.items.some((it) => it.varName === name) || rebindsName(st.body, name)
    }
    return false
  })
}

/** Every imported name with what it stands for; null when one name stands for two things. */
export function collectImports(
  stmts: readonly PyStmt[],
  found = new Map<string, string>()
): Map<string, string> | null {
  for (const st of stmts) {
    if (st.kind === 'import' || st.kind === 'from_import') {
      for (const it of st.items) {
        const whole = st.kind === 'import' && it.name.includes('.') && it.alias === it.name.split('.')[0]
        const meaning = st.kind === 'from_import' ? `${st.module}:${it.name}` : whole ? it.alias : it.name
        if ((found.get(it.alias) ?? meaning) !== meaning) { return null }
        found.set(it.alias, meaning)
      }
    }
    const inner = st.kind === 'if' ? [st.body, st.orelse] : 'body' in st ? [st.body] : []
    if (inner.some((body) => collectImports(body, found) === null)) { return null }
  }
  return found
}

export function prepassStmts(
  stmts: readonly PyStmt[],
  assignCounts: Map<string, number>,
  userFns: Set<string>,
  fnCalls: Map<string, Set<string>>,
  curFn: string | null
): boolean {
  for (const st of stmts) {
    if (st.kind === 'assign') {
      const names: string[] = []
      if (!collectTargetNames(st.target, names)) { return false }
      names.forEach((n) => assignCounts.set(n, (assignCounts.get(n) ?? 0) + 1))
      recordExprCalls(st.value, curFn, fnCalls)
    } else if (st.kind === 'aug_assign') {
      if (st.target.includes('__') || PY_RESERVED_BINDINGS.has(st.target)) { return false }
      assignCounts.set(st.target, (assignCounts.get(st.target) ?? 0) + 1)
      recordExprCalls(st.value, curFn, fnCalls)
    } else if (st.kind === 'expr') { recordExprCalls(st.value, curFn, fnCalls) }
    else if (st.kind === 'return') { if (st.value) { recordExprCalls(st.value, curFn, fnCalls) } }
    else if (st.kind === 'assert') {
      recordExprCalls(st.test, curFn, fnCalls)
      if (st.msg) { recordExprCalls(st.msg, curFn, fnCalls) }
    } else if (st.kind === 'if') {
      recordExprCalls(st.test, curFn, fnCalls)
      if (!prepassStmts(st.body, assignCounts, userFns, fnCalls, curFn)) { return false }
      if (!prepassStmts(st.orelse, assignCounts, userFns, fnCalls, curFn)) { return false }
    } else if (st.kind === 'for') {
      const names: string[] = []
      if (!collectTargetNames(st.target, names)) { return false }
      names.forEach((n) => assignCounts.set(n, (assignCounts.get(n) ?? 0) + 2))
      recordExprCalls(st.iter, curFn, fnCalls)
      if (!prepassStmts(st.body, assignCounts, userFns, fnCalls, curFn)) { return false }
    } else if (st.kind === 'while') {
      recordExprCalls(st.test, curFn, fnCalls)
      if (!prepassStmts(st.body, assignCounts, userFns, fnCalls, curFn)) { return false }
    } else if (st.kind === 'with') {
      for (const it of st.items) {
        recordExprCalls(it.context, curFn, fnCalls)
        if (it.varName) {
          if (it.varName.includes('__') || PY_RESERVED_BINDINGS.has(it.varName)) { return false }
          assignCounts.set(it.varName, (assignCounts.get(it.varName) ?? 0) + 1)
        }
      }
      if (!prepassStmts(st.body, assignCounts, userFns, fnCalls, curFn)) { return false }
    } else if (st.kind === 'def') {
      if (curFn !== null || st.name.includes('__') || PY_RESERVED_BINDINGS.has(st.name) || userFns.has(st.name)) {
        return false
      }
      if (st.params.some((p) => p.includes('__') || PY_RESERVED_BINDINGS.has(p))) { return false }
      userFns.add(st.name)
      const localCounts = new Map<string, number>()
      if (!prepassStmts(st.body, localCounts, userFns, fnCalls, st.name)) { return false }
    }
  }
  return true
}

export function hasRecursionCycle(userFns: ReadonlySet<string>, fnCalls: ReadonlyMap<string, Set<string>>): boolean {
  const state = new Map<string, number>()
  const dfs = (fn: string): boolean => {
    state.set(fn, 1)
    for (const callee of fnCalls.get(fn) ?? []) {
      if (!userFns.has(callee)) { continue }
      const s = state.get(callee) ?? 0
      if (s === 1 || (s === 0 && dfs(callee))) { return true }
    }
    state.set(fn, 2)
    return false
  }
  for (const fn of userFns) {
    if ((state.get(fn) ?? 0) === 0 && dfs(fn)) { return true }
  }
  return false
}

export function isBoundedWhileLoop(
  test: PyExpr,
  body: readonly PyStmt[],
  env: ReadonlyMap<string, ValInfo>
): boolean {
  if (test.kind !== 'compare' || test.ops.length !== 1 || test.left.kind !== 'name') { return false }
  const loopVar = test.left.id
  if (!env.has(loopVar)) { return false }
  const op = test.ops[0]!
  const rhs = test.comparators[0]!
  const rhsBounded =
    (rhs.kind === 'num' && Number.isFinite(rhs.value) && Math.abs(rhs.value) <= PY_MAX_RANGE) ||
    (rhs.kind === 'call' && rhs.func.kind === 'name' && rhs.func.id === 'len' && rhs.args.length === 1)
  if (!rhsBounded) { return false }
  const expectInc = op === '<' || op === '<='
  const expectDec = op === '>' || op === '>='
  if (!expectInc && !expectDec) { return false }
  let sawValidStep = false
  for (const st of body) {
    if (st.kind === 'aug_assign' && st.target === loopVar) {
      if (st.value.kind !== 'num' || st.value.value <= 0) { return false }
      if ((expectInc && st.op === '+=') || (expectDec && st.op === '-=')) {
        sawValidStep = true
      } else {
        return false
      }
    } else if (st.kind === 'assign' && st.target.kind === 'name' && st.target.id === loopVar) {
      return false
    }
  }
  return sawValidStep
}
