// Strict AST semantic validator and static path resolver for read-only Python scripts.
import {
  PY_ALLOWED_MODULES,
  PY_RESERVED_BINDINGS,
  PY_SAFE_CALLBACK_BUILTINS
} from './pelago-direct-python-allowlist'
import {
  checkPythonCall,
  joinStaticPaths,
  PY_OWN_DELETE_OS_SYMS,
  type CallCheckHost,
  type PythonReadAccessKind,
  type PythonScriptOpenTarget,
  type ValInfo
} from './pelago-direct-python-calls'
import {
  parseReadOnlyPythonAst,
  type PyCompClause,
  type PyExpr,
  type PyStmt,
  type PyTarget
} from './pelago-direct-python-parser'
import {
  collectImports,
  collectTargetNames,
  hasRecursionCycle,
  isBoundedWhileLoop,
  prepassStmts,
  rebindsName
} from './pelago-direct-python-prepass'
import {
  evalAttrAccess,
  evalStaticListInEnv,
  evalStaticStringsInEnv
} from './pelago-direct-python-static'

export type ReadOnlyPythonSourceAnalysis = {
  code: string
  opens: string[]
  targets: PythonScriptOpenTarget[]
  hasImport: boolean
  usesXml: boolean
}

export type OwnDeletePythonSourceAnalysis = ReadOnlyPythonSourceAnalysis & {
  deletes: string[]
}

function inspectPythonSourceInternal(
  source: string,
  allowOwnFileDelete: boolean
): OwnDeletePythonSourceAnalysis | null {
  const ast = parseReadOnlyPythonAst(source)
  if (!ast || ast.length === 0) { return null }

  const assignCounts = new Map<string, number>()
  const userFns = new Set<string>()
  const fnCalls = new Map<string, Set<string>>()
  if (!prepassStmts(ast, assignCounts, userFns, fnCalls, null) || hasRecursionCycle(userFns, fnCalls)) {
    return null
  }

  // Known before the first line is read: a loop runs a line again after a later one gave its name a new meaning.
  const imports = collectImports(ast)
  if (!imports || [...imports.keys()].some((name) => userFns.has(name))) { return null }

  const targets: PythonScriptOpenTarget[] = []
  const deletes: string[] = []
  const importedNames: ReadonlySet<string> = new Set(imports.keys())
  let hasImport = false
  let usesXml = false
  let powCount = 0
  let seqMulCount = 0
  let sleepCount = 0

  const addOpen = (paths: readonly string[], kind: PythonReadAccessKind): boolean => {
    if (paths.length === 0 || targets.length + paths.length > 256) { return false }
    for (const path of paths) { targets.push({ path, kind }) }
    return true
  }
  const addDelete = (paths: readonly string[]): boolean => {
    if (paths.length === 0 || deletes.length + paths.length > 64) { return false }
    for (const path of paths) { deletes.push(path) }
    return true
  }

  const runScope = (stmts: readonly PyStmt[], env: Map<string, ValInfo>, inDef: boolean): boolean => {
    const evalStaticStrings = (expr: PyExpr): string[] | null => evalStaticStringsInEnv(expr, env, evalExpr)
    const evalStaticList = (expr: PyExpr): string[] | null => evalStaticListInEnv(expr, env, evalExpr)
    const host: CallCheckHost = {
      evalExpr: (e, cb) => evalExpr(e, cb),
      evalStaticStrings,
      addOpen,
      ...(allowOwnFileDelete ? { addDelete } : {}),
      markImport: () => { hasImport = true },
      markXml: () => { usesXml = true },
      useSleep: () => (sleepCount += 1) <= 1,
      userFns
    }

    const evalExpr = (expr: PyExpr, allowCallbackRef = false): ValInfo | null => {
      if (expr.kind === 'num' || expr.kind === 'bool' || expr.kind === 'none') { return { kind: 'obj', objKind: 'generic' } }
      if (expr.kind === 'str' || expr.kind === 'bytes') {
        return { kind: 'obj', objKind: 'generic', ...(expr.kind === 'str' ? { staticStrings: [expr.value] } : {}), isSeq: true }
      }
      if (expr.kind === 'fstr') {
        for (const p of expr.parts) { if (p.kind === 'expr' && !evalExpr(p.expr)) { return null } }
        const s = evalStaticStrings(expr)
        return { kind: 'obj', objKind: 'generic', ...(s ? { staticStrings: s } : {}), isSeq: true }
      }
      if (expr.kind === 'name') {
        if (expr.id.includes('__')) { return null }
        const bound = env.get(expr.id)
        if (bound) {
          return (bound.kind === 'module' || bound.kind === 'mod_sym' || bound.kind === 'user_fn') && !allowCallbackRef ? null : bound
        }
        return allowCallbackRef && PY_SAFE_CALLBACK_BUILTINS.has(expr.id) ? { kind: 'obj', objKind: 'generic' } : null
      }
      if (expr.kind === 'attr') { return evalAttrAccess(expr, allowCallbackRef, evalExpr, allowOwnFileDelete) }
      if (expr.kind === 'call') { return checkPythonCall(expr.func, expr.args, expr.kwargs, host) }
      if (expr.kind === 'subscript') {
        const base = evalExpr(expr.obj)
        if (!base || base.kind !== 'obj') { return null }
        if (expr.index.kind === 'slice') {
          if ((expr.index.lower && !evalExpr(expr.index.lower)) || (expr.index.upper && !evalExpr(expr.index.upper)) || (expr.index.step && !evalExpr(expr.index.step))) { return null }
        } else if (!evalExpr(expr.index)) { return null }
        return base.objKind === 'workbook' ? { kind: 'obj', objKind: 'worksheet' } : { kind: 'obj', objKind: 'generic' }
      }
      if (expr.kind === 'binop') {
        const l = evalExpr(expr.left), r = evalExpr(expr.right)
        if (!l || !r || l.kind !== 'obj' || r.kind !== 'obj') { return null }
        if (expr.op === '**') {
          const expNode = expr.right.kind === 'unary' && (expr.right.op === '+' || expr.right.op === '-') ? expr.right.operand : expr.right
          if ((powCount += 1) > 2 || expNode.kind !== 'num' || expNode.value > 64 || (expr.left.kind === 'binop' && expr.left.op === '**')) { return null }
        }
        if (expr.op === '*' && (l.isSeq || r.isSeq)) {
          const countExpr = l.isSeq ? expr.right : expr.left
          if ((seqMulCount += 1) > 2 || countExpr.kind !== 'num' || countExpr.value > 200) { return null }
          return { kind: 'obj', objKind: 'generic', isSeq: true }
        }
        if (expr.op === '/' && l.objKind === 'path') {
          const rStrs = evalStaticStrings(expr.right)
          const joined = l.staticStrings && rStrs ? joinStaticPaths(l.staticStrings, rStrs) : null
          return { kind: 'obj', objKind: 'path', ...(joined ? { staticStrings: joined } : {}) }
        }
        if (expr.op === '+' && l.staticStrings && r.staticStrings) {
          const joined = evalStaticStrings(expr)
          return { kind: 'obj', objKind: 'generic', ...(joined ? { staticStrings: joined } : {}), isSeq: true }
        }
        return { kind: 'obj', objKind: 'generic', isSeq: Boolean(l.isSeq && r.isSeq) }
      }
      if (expr.kind === 'unary') { return evalExpr(expr.operand) ? { kind: 'obj', objKind: 'generic' } : null }
      if (expr.kind === 'boolop') { return expr.values.every((v) => evalExpr(v) !== null) ? { kind: 'obj', objKind: 'generic' } : null }
      if (expr.kind === 'compare') { return evalExpr(expr.left) && expr.comparators.every((c) => evalExpr(c) !== null) ? { kind: 'obj', objKind: 'generic' } : null }
      if (expr.kind === 'ifexpr') { return evalExpr(expr.test) && evalExpr(expr.body) && evalExpr(expr.orelse) ? { kind: 'obj', objKind: 'generic' } : null }
      if (expr.kind === 'lambda') {
        if (expr.params.some((p) => p.includes('__') || PY_RESERVED_BINDINGS.has(p) || importedNames.has(p))) { return null }
        const subEnv = new Map(env)
        expr.params.forEach((p) => subEnv.set(p, { kind: 'obj', objKind: 'generic' }))
        return runScope([{ kind: 'expr', value: expr.body }], subEnv, true) ? { kind: 'lambda' } : null
      }
      if (expr.kind === 'list' || expr.kind === 'tuple' || expr.kind === 'set') {
        return expr.items.every((it) => evalExpr(it) !== null) ? { kind: 'obj', objKind: 'generic', isSeq: expr.kind !== 'set' } : null
      }
      if (expr.kind === 'dict') {
        return expr.entries.every((e) => evalExpr(e.key) !== null && evalExpr(e.value) !== null) ? { kind: 'obj', objKind: 'generic' } : null
      }
      if (expr.kind === 'comp' || expr.kind === 'dict_comp') {
        const subEnv = new Map(env)
        const checkClauses = (clauses: readonly PyCompClause[]): boolean => {
          for (const cl of clauses) {
            if (!runScope([{ kind: 'expr', value: cl.iter }], subEnv, inDef)) { return false }
            const names: string[] = []
            if (!collectTargetNames(cl.target, names) || names.some((n) => importedNames.has(n))) { return false }
            const staticItems = cl.target.kind === 'name' ? evalStaticList(cl.iter) : null
            names.forEach((n) => subEnv.set(n, { kind: 'obj', objKind: 'generic', ...(staticItems ? { staticStrings: staticItems } : {}) }))
            if (cl.ifs.some((cond) => !runScope([{ kind: 'expr', value: cond }], subEnv, inDef))) { return false }
          }
          return true
        }
        if (!checkClauses(expr.clauses)) { return null }
        const bodyStmts: PyStmt[] = expr.kind === 'comp'
          ? [{ kind: 'expr', value: expr.elt }]
          : [{ kind: 'expr', value: expr.key }, { kind: 'expr', value: expr.value }]
        return runScope(bodyStmts, subEnv, inDef) ? { kind: 'obj', objKind: 'generic', isSeq: true } : null
      }
      return null
    }

    const bindTarget = (target: PyTarget, val: ValInfo): boolean => {
      if (target.kind === 'name') {
        if (importedNames.has(target.id) || userFns.has(target.id)) { return false }
        const isSingle = !inDef && (assignCounts.get(target.id) ?? 0) === 1
        if (val.kind === 'obj') { env.set(target.id, isSingle ? val : { kind: 'obj', objKind: val.objKind, isSeq: val.isSeq }); return true }
        if (val.kind === 'lambda') { env.set(target.id, val); return true }
        return false
      }
      if (target.kind === 'tuple') { return target.items.every((it) => bindTarget(it, { kind: 'obj', objKind: 'generic' })) }
      const base = env.get(target.base)
      return Boolean(base?.kind === 'obj' && base.objKind === 'generic' && evalExpr(target.index) !== null)
    }

    for (const st of stmts) {
      if (st.kind === 'import') {
        hasImport = true
        for (const it of st.items) {
          if (it.alias.includes('__') || PY_RESERVED_BINDINGS.has(it.alias) || !PY_ALLOWED_MODULES[it.name]) { return false }
          const boundMod = it.name.includes('.') && it.alias === it.name.split('.')[0] ? it.alias : it.name
          if (!PY_ALLOWED_MODULES[boundMod]) { return false }
          env.set(it.alias, { kind: 'module', mod: boundMod })
        }
      } else if (st.kind === 'from_import') {
        hasImport = true
        const allowed = PY_ALLOWED_MODULES[st.module]
        if (!allowed) { return false }
        for (const it of st.items) {
          const allowDelImport = allowOwnFileDelete && st.module === 'os' && PY_OWN_DELETE_OS_SYMS.has(it.name)
          if (it.name === '*' || it.alias.includes('__') || PY_RESERVED_BINDINGS.has(it.alias) || (!allowed.has(it.name) && !allowDelImport)) { return false }
          const subMod = `${st.module}.${it.name}`
          env.set(it.alias, PY_ALLOWED_MODULES[subMod] ? { kind: 'module', mod: subMod } : { kind: 'mod_sym', mod: st.module, sym: it.name })
        }
      } else if (st.kind === 'assign') {
        const val = evalExpr(st.value)
        if (!val || !bindTarget(st.target, val)) { return false }
      } else if (st.kind === 'aug_assign') {
        const cur = env.get(st.target)
        if (!cur || cur.kind !== 'obj' || cur.objKind !== 'generic' || importedNames.has(st.target) || !evalExpr(st.value)) { return false }
      } else if (st.kind === 'expr') { if (!evalExpr(st.value)) { return false } }
      else if (st.kind === 'assert') { if (!evalExpr(st.test) || (st.msg && !evalExpr(st.msg))) { return false } }
      else if (st.kind === 'return') { if (!inDef || (st.value && !evalExpr(st.value))) { return false } }
      else if (st.kind === 'if') { if (!evalExpr(st.test) || !runScope(st.body, env, inDef) || !runScope(st.orelse, env, inDef)) { return false } }
      else if (st.kind === 'for') {
        if (!evalExpr(st.iter)) { return false }
        const staticItems =
          st.target.kind === 'name' && !rebindsName(st.body, st.target.id) ? evalStaticList(st.iter) : null
        const loopEnv = new Map(env), names: string[] = []
        if (!collectTargetNames(st.target, names) || names.some((n) => importedNames.has(n))) { return false }
        names.forEach((n) => loopEnv.set(n, { kind: 'obj', objKind: 'generic', ...(staticItems ? { staticStrings: staticItems } : {}) }))
        if (!runScope(st.body, loopEnv, inDef)) { return false }
        for (const [k, v] of loopEnv) { if (!names.includes(k) && !env.has(k) && v.kind === 'obj') { env.set(k, { kind: 'obj', objKind: v.objKind, isSeq: v.isSeq }) } }
      } else if (st.kind === 'while') {
        if (!evalExpr(st.test) || !isBoundedWhileLoop(st.test, st.body, env) || !runScope(st.body, env, inDef)) { return false }
      } else if (st.kind === 'with') {
        const subEnv = new Map(env)
        for (const it of st.items) {
          const val = evalExpr(it.context)
          if (!val || val.kind !== 'obj' || !['file', 'zipfile', 'image'].includes(val.objKind)) { return false }
          if (it.varName) { if (importedNames.has(it.varName)) { return false } subEnv.set(it.varName, val) }
        }
        if (!runScope(st.body, subEnv, inDef)) { return false }
        for (const [k, v] of subEnv) { if (!env.has(k) && v.kind === 'obj') { env.set(k, v) } }
      } else if (st.kind === 'def') {
        env.set(st.name, { kind: 'user_fn', name: st.name })
        const fnEnv = new Map(env)
        st.params.forEach((p) => fnEnv.set(p, { kind: 'obj', objKind: 'generic' }))
        if (!runScope(st.body, fnEnv, true)) { return false }
      }
    }
    return true
  }

  if (!runScope(ast, new Map(), false)) { return null }
  return { code: source, opens: [...new Set(targets.map((t) => t.path))], targets, deletes: [...new Set(deletes)], hasImport, usesXml }
}

/** Strict allowlist AST validator for read-only Python scripts (source only). */
export function inspectReadOnlyPythonSource(source: string): ReadOnlyPythonSourceAnalysis | null {
  const res = inspectPythonSourceInternal(source, false)
  if (!res) { return null }
  return { code: res.code, opens: res.opens, targets: res.targets, hasImport: res.hasImport, usesXml: res.usesXml }
}

/** Strict allowlist AST validator for Python scripts that only delete statically known files (+ read-only ops). */
export function inspectOwnDeletePythonSource(source: string): OwnDeletePythonSourceAnalysis | null {
  const res = inspectPythonSourceInternal(source, true)
  return res && res.deletes.length > 0 ? res : null
}
