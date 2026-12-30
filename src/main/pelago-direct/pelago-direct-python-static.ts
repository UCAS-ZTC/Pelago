// Static string/path evaluator and attribute lookup helpers for the read-only Python AST checker.
import {
  PY_ALLOWED_MODULES,
  PY_MAX_STATIC_PATHS,
  PY_OBJECT_ATTRS
} from './pelago-direct-python-allowlist'
import type { PyExpr } from './pelago-direct-python-ast'
import {
  joinStaticPaths,
  PY_OWN_DELETE_OS_SYMS,
  type ValInfo
} from './pelago-direct-python-calls'

const VALUE_MOD_CONSTS = new Set([
  'pi', 'e', 'tau', 'inf', 'nan', 'ascii_letters', 'ascii_lowercase', 'ascii_uppercase',
  'digits', 'hexdigits', 'octdigits', 'punctuation', 'printable', 'whitespace',
  'month_name', 'day_name', 'day_abbr', 'month_abbr', 'mdays'
])
const NON_VALUE_METHODS = new Set([
  'join', 'split', 'read', 'read_text', 'read_bytes', 'open', 'close', 'stat', 'iterdir',
  'namelist', 'testzip', 'findall', 'find', 'decode', 'encode', 'reconfigure', 'getexif',
  'iter_rows', 'iter_cols', 'cell'
])

export function evalStaticStringsInEnv(
  expr: PyExpr,
  env: ReadonlyMap<string, ValInfo>,
  evalExpr: (e: PyExpr, cb?: boolean) => ValInfo | null
): string[] | null {
  if (expr.kind === 'str') { return [expr.value] }
  if (expr.kind === 'name') {
    const info = env.get(expr.id)
    return info?.kind === 'obj' && info.staticStrings ? info.staticStrings : null
  }
  if (expr.kind === 'fstr') {
    let acc = ['']
    for (const p of expr.parts) {
      if (p.kind === 'lit') { acc = acc.map((s) => s + p.value); continue }
      if (p.spec) { return null }
      const vals = evalStaticStringsInEnv(p.expr, env, evalExpr)
      if (!vals) { return null }
      const next: string[] = []
      for (const a of acc) {
        for (const v of vals) {
          next.push(a + v)
          if (next.length > PY_MAX_STATIC_PATHS) { return null }
        }
      }
      acc = next
    }
    return acc
  }
  if (expr.kind === 'binop' && expr.op === '+') {
    const l = evalStaticStringsInEnv(expr.left, env, evalExpr)
    const r = evalStaticStringsInEnv(expr.right, env, evalExpr)
    if (!l || !r) { return null }
    const out: string[] = []
    for (const a of l) {
      for (const b of r) {
        out.push(a + b)
        if (out.length > PY_MAX_STATIC_PATHS) { return null }
      }
    }
    return out
  }
  if (expr.kind === 'binop' && expr.op === '/') {
    const lInfo = evalExpr(expr.left)
    if (lInfo?.kind === 'obj' && lInfo.objKind === 'path' && lInfo.staticStrings) {
      const r = evalStaticStringsInEnv(expr.right, env, evalExpr)
      return r ? joinStaticPaths(lInfo.staticStrings, r) : null
    }
  }
  if (expr.kind === 'call') {
    const v = evalExpr(expr)
    return v?.kind === 'obj' && v.staticStrings ? v.staticStrings : null
  }
  return null
}

export function evalStaticListInEnv(
  expr: PyExpr,
  env: ReadonlyMap<string, ValInfo>,
  evalExpr: (e: PyExpr, cb?: boolean) => ValInfo | null
): string[] | null {
  if (expr.kind !== 'list' && expr.kind !== 'tuple') { return null }
  const out: string[] = []
  for (const it of expr.items) {
    const vals = evalStaticStringsInEnv(it, env, evalExpr)
    if (!vals) { return null }
    out.push(...vals)
    if (out.length > PY_MAX_STATIC_PATHS) { return null }
  }
  return out.length > 0 ? out : null
}

export function evalAttrAccess(
  expr: Extract<PyExpr, { kind: 'attr' }>,
  allowCallbackRef: boolean,
  evalExpr: (e: PyExpr, cb?: boolean) => ValInfo | null,
  allowOwnFileDelete = false
): ValInfo | null {
  if (expr.attr.includes('__') && expr.attr !== '__version__') { return null }
  const base = evalExpr(expr.obj, true)
  if (!base) { return null }
  if (base.kind === 'module') {
    if (base.mod === 'os' && expr.attr === 'path') { return { kind: 'module', mod: 'os.path' } }
    if (base.mod === 'sys' && expr.attr === 'stdout') { return { kind: 'obj', objKind: 'sys_stdout' } }
    if (base.mod === 'PIL' && expr.attr === 'Image') { return { kind: 'module', mod: 'PIL.Image' } }
    if (base.mod === 'xml.etree' && expr.attr === 'ElementTree') { return { kind: 'module', mod: 'xml.etree.ElementTree' } }
    const isAllowedDelete = allowOwnFileDelete && base.mod === 'os' && PY_OWN_DELETE_OS_SYMS.has(expr.attr)
    if (!PY_ALLOWED_MODULES[base.mod]?.has(expr.attr) && !isAllowedDelete) { return null }
    if (expr.attr === '__version__' || expr.attr === 'version' || /^[A-Z0-9_]+$/.test(expr.attr) || VALUE_MOD_CONSTS.has(expr.attr)) {
      return { kind: 'obj', objKind: 'generic' }
    }
    return allowCallbackRef ? { kind: 'mod_sym', mod: base.mod, sym: expr.attr } : null
  }
  if (base.kind !== 'obj' || expr.attr === '__version__' || !PY_OBJECT_ATTRS[base.objKind]?.has(expr.attr)) {
    return null
  }
  if (NON_VALUE_METHODS.has(expr.attr) && !allowCallbackRef) { return null }
  return base.objKind === 'workbook' && expr.attr === 'active'
    ? { kind: 'obj', objKind: 'worksheet' }
    : { kind: 'obj', objKind: 'generic' }
}
