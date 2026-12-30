// Builtin, object-method, and top-level call validation for the read-only Python AST checker.
import {
  PY_MAX_RANGE,
  PY_OBJECT_ATTRS,
  PY_SAFE_BUILTINS,
  PY_SAFE_ISINSTANCE_TYPES
} from './pelago-direct-python-allowlist'
import type { PyExpr, PyKwarg } from './pelago-direct-python-ast'
import {
  checkModuleSymbolCall,
  evalCallback,
  getKwarg,
  hasDuplicateKwargs,
  joinStaticPaths,
  OPEN_KWARGS,
  validateReadOnlyOpenArgs,
  type CallCheckHost,
  type ValInfo
} from './pelago-direct-python-mod-calls'

export {
  joinStaticPaths,
  PY_OWN_DELETE_OS_SYMS,
  type CallCheckHost,
  type PythonReadAccessKind,
  type PythonScriptOpenTarget,
  type ValInfo
} from './pelago-direct-python-mod-calls'

const PATH_OPEN_KWARGS = new Set(['mode', 'encoding', 'errors', 'newline'])
const READ_TEXT_KWARGS = new Set(['encoding', 'errors'])
const PRINT_KWARGS = new Set(['sep', 'end', 'flush'])
const MOD_CLASSMETHODS: Readonly<Record<string, ReadonlySet<string>>> = {
  'datetime.date': new Set(['today', 'fromtimestamp', 'fromisoformat', 'fromordinal']),
  'datetime.datetime': new Set(['now', 'today', 'fromtimestamp', 'utcfromtimestamp', 'fromisoformat', 'strptime', 'combine']),
  'datetime.time': new Set(['fromisoformat']),
  'collections.Counter': new Set(['fromkeys']),
  'collections.OrderedDict': new Set(['fromkeys'])
}

function isBoundedRangeArg(expr: PyExpr): boolean {
  if (expr.kind === 'num') { return Number.isFinite(expr.value) && Math.abs(expr.value) <= PY_MAX_RANGE }
  if (expr.kind === 'unary' && (expr.op === '+' || expr.op === '-') && expr.operand.kind === 'num') {
    return Number.isFinite(expr.operand.value) && Math.abs(expr.operand.value) <= PY_MAX_RANGE
  }
  if (expr.kind === 'call' && expr.func.kind === 'name' && expr.func.id === 'len' && expr.args.length === 1 && expr.kwargs.length === 0) {
    return true
  }
  if (expr.kind === 'binop' && (expr.op === '+' || expr.op === '-')) {
    return (isBoundedRangeArg(expr.left) && expr.right.kind === 'num' && Math.abs(expr.right.value) <= 10_000) ||
      (isBoundedRangeArg(expr.right) && expr.left.kind === 'num' && Math.abs(expr.left.value) <= 10_000)
  }
  return false
}

function checkBuiltinCall(
  name: string,
  args: readonly PyExpr[],
  kwargs: readonly PyKwarg[],
  host: CallCheckHost
): ValInfo | null {
  if (hasDuplicateKwargs(kwargs)) { return null }
  if (name === 'open') {
    const paths = validateReadOnlyOpenArgs(args, kwargs, host, OPEN_KWARGS, true)
    return paths && host.addOpen(paths, 'read') ? { kind: 'obj', objKind: 'file' } : null
  }
  if (name === 'hasattr') {
    if (args.length !== 2 || kwargs.length !== 0 || args[1]!.kind !== 'str' || args[1]!.value !== '__version__') {
      return null
    }
    const target = host.evalExpr(args[0]!, true)
    return target?.kind === 'module' ? { kind: 'obj', objKind: 'generic' } : null
  }
  if (name === '__import__') {
    if (args.length !== 1 || kwargs.length !== 0 || args[0]!.kind !== 'str') { return null }
    const mod = args[0]!.value
    if (mod !== 'math' && mod !== 'datetime') { return null }
    host.markImport()
    return { kind: 'module', mod }
  }
  if (name === 'print') {
    if (kwargs.some((k) => !PRINT_KWARGS.has(k.name))) { return null }
    for (const a of args) { if (!host.evalExpr(a)) { return null } }
    for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
    return { kind: 'obj', objKind: 'generic' }
  }
  if (name === 'range') {
    if (args.length < 1 || args.length > 3 || kwargs.length !== 0) { return null }
    for (const a of args) { if (!isBoundedRangeArg(a) || !host.evalExpr(a)) { return null } }
    return { kind: 'obj', objKind: 'generic', isSeq: true }
  }
  if (name === 'isinstance') {
    if (args.length !== 2 || kwargs.length !== 0 || !host.evalExpr(args[0]!)) { return null }
    const checkType = (t: PyExpr): boolean =>
      (t.kind === 'name' && PY_SAFE_ISINSTANCE_TYPES.has(t.id)) ||
      (t.kind === 'tuple' && t.items.length > 0 && t.items.every((it) => it.kind === 'name' && PY_SAFE_ISINSTANCE_TYPES.has(it.id)))
    return checkType(args[1]!) ? { kind: 'obj', objKind: 'generic' } : null
  }
  if (!PY_SAFE_BUILTINS.has(name)) { return null }
  const allowFirstCb = name === 'map' || name === 'filter'
  // `iter(f, end)` calls until a value comes that may never come.
  if (name === 'iter' && args.length !== 1) { return null }
  for (let i = 0; i < args.length; i += 1) {
    if (!(allowFirstCb && i === 0 ? evalCallback(args[i]!, host) : host.evalExpr(args[i]!))) { return null }
  }
  for (const k of kwargs) {
    if (k.name === 'file' || !(k.name === 'key' ? evalCallback(k.value, host) : host.evalExpr(k.value))) { return null }
  }
  if (name === 'chr' && args.length === 1 && kwargs.length === 0 && args[0]!.kind === 'num') {
    const code = args[0]!.value
    if (Number.isInteger(code) && code >= 0 && code <= 0x10ffff) {
      return { kind: 'obj', objKind: 'generic', staticStrings: [String.fromCodePoint(code)], isSeq: true }
    }
  }
  return { kind: 'obj', objKind: 'generic', isSeq: ['list', 'tuple', 'str'].includes(name) }
}

function checkMethodCall(
  receiver: ValInfo,
  attr: string,
  args: readonly PyExpr[],
  kwargs: readonly PyKwarg[],
  host: CallCheckHost
): ValInfo | null {
  if (hasDuplicateKwargs(kwargs)) { return null }
  if (receiver.kind === 'module') { return checkModuleSymbolCall(receiver.mod, attr, args, kwargs, host) }
  if (receiver.kind === 'mod_sym') {
    const clsMethods = MOD_CLASSMETHODS[`${receiver.mod}.${receiver.sym}`]
    if (!clsMethods || !clsMethods.has(attr)) { return null }
    for (const a of args) { if (!host.evalExpr(a)) { return null } }
    for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
    return { kind: 'obj', objKind: 'generic' }
  }
  if (receiver.kind !== 'obj') { return null }
  if (receiver.objKind === 'path' && attr === 'unlink' && host.addDelete) {
    if (!receiver.staticStrings || args.length > 1 || kwargs.some((k) => k.name !== 'missing_ok')) { return null }
    if (args.length === 1 && kwargs.length > 0) { return null }
    const missingOk = args[0] ?? getKwarg(kwargs, 'missing_ok')
    if (missingOk && !host.evalExpr(missingOk)) { return null }
    return host.addDelete(receiver.staticStrings) ? { kind: 'obj', objKind: 'generic' } : null
  }
  if (!PY_OBJECT_ATTRS[receiver.objKind]?.has(attr)) { return null }
  if (receiver.objKind === 'sys_stdout') {
    if (attr !== 'reconfigure' || args.length !== 0 || kwargs.length !== 1 || kwargs[0]!.name !== 'encoding') {
      return null
    }
    const enc = kwargs[0]!.value
    return enc.kind === 'str' && /^utf-?8$/i.test(enc.value) ? { kind: 'obj', objKind: 'generic' } : null
  }
  if (receiver.objKind === 'path') {
    if (!receiver.staticStrings) { return null }
    if (attr === 'joinpath') {
      if (kwargs.length !== 0) { return null }
      let acc: string[] | null = receiver.staticStrings
      for (const a of args) {
        if (!host.evalExpr(a)) { return null }
        const strs = host.evalStaticStrings(a)
        acc = strs && acc ? joinStaticPaths(acc, strs) : null
        if (!acc) { return null }
      }
      return { kind: 'obj', objKind: 'path', staticStrings: acc }
    }
    if (attr === 'read_text') {
      if (args.length > 0 || kwargs.some((k) => !READ_TEXT_KWARGS.has(k.name))) { return null }
      for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
      return host.addOpen(receiver.staticStrings, 'read') ? { kind: 'obj', objKind: 'generic', isSeq: true } : null
    }
    if (attr === 'read_bytes') {
      return args.length === 0 && kwargs.length === 0 && host.addOpen(receiver.staticStrings, 'read')
        ? { kind: 'obj', objKind: 'generic', isSeq: true }
        : null
    }
    if (attr === 'open') {
      const ok = validateReadOnlyOpenArgs(args, kwargs, host, PATH_OPEN_KWARGS, false)
      return ok && host.addOpen(receiver.staticStrings, 'read') ? { kind: 'obj', objKind: 'file' } : null
    }
    if (attr === 'stat') {
      return args.length === 0 && kwargs.length === 0 && host.addOpen(receiver.staticStrings, 'stat')
        ? { kind: 'obj', objKind: 'stat' }
        : null
    }
    if (attr === 'exists' || attr === 'is_file' || attr === 'is_dir') {
      return args.length === 0 && kwargs.length === 0 && host.addOpen(receiver.staticStrings, 'stat')
        ? { kind: 'obj', objKind: 'generic' }
        : null
    }
    if (attr === 'iterdir') {
      return args.length === 0 && kwargs.length === 0 && host.addOpen(receiver.staticStrings, 'listdir')
        ? { kind: 'obj', objKind: 'generic' }
        : null
    }
  }
  if (receiver.objKind === 'zipfile') {
    if (attr === 'read') {
      return args.length === 1 && kwargs.length === 0 && host.evalExpr(args[0]!)
        ? { kind: 'obj', objKind: 'generic', isSeq: true }
        : null
    }
    if (attr === 'open') {
      if (args.length < 1 || args.length > 2 || kwargs.some((k) => k.name !== 'mode')) { return null }
      const modeExpr = args[1] ?? getKwarg(kwargs, 'mode')
      if (modeExpr && (modeExpr.kind !== 'str' || modeExpr.value !== 'r')) { return null }
      return host.evalExpr(args[0]!) ? { kind: 'obj', objKind: 'file' } : null
    }
  }
  for (const a of args) { if (!host.evalExpr(a)) { return null } }
  for (const k of kwargs) { if (!(k.name === 'key' ? evalCallback(k.value, host) : host.evalExpr(k.value))) { return null } }
  return {
    kind: 'obj',
    objKind: 'generic',
    isSeq: ['decode', 'read', 'splitlines', 'split', 'join'].includes(attr)
  }
}

/** Validates a Python call expression and returns its result value descriptor, or null when disallowed. */
export function checkPythonCall(
  func: PyExpr,
  args: readonly PyExpr[],
  kwargs: readonly PyKwarg[],
  host: CallCheckHost
): ValInfo | null {
  if (func.kind === 'name') {
    if (host.userFns.has(func.id)) {
      for (const a of args) { if (!host.evalExpr(a)) { return null } }
      for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
      return { kind: 'obj', objKind: 'generic' }
    }
    const sym = host.evalExpr(func, true)
    if (sym?.kind === 'mod_sym') { return checkModuleSymbolCall(sym.mod, sym.sym, args, kwargs, host) }
    if (sym?.kind === 'lambda') {
      for (const a of args) { if (!host.evalExpr(a)) { return null } }
      for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
      return { kind: 'obj', objKind: 'generic' }
    }
    return checkBuiltinCall(func.id, args, kwargs, host)
  }
  if (func.kind === 'attr') {
    const recv = host.evalExpr(func.obj, true)
    return recv ? checkMethodCall(recv, func.attr, args, kwargs, host) : null
  }
  return null
}
