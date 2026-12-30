// Module-level call validators (`io.open`, `Path`, `os.path`, `ZipFile`, `ET`, `docx`, `openpyxl`, `Image`, `re`, `json`, `csv`).
import {
  isSafeRegexPattern,
  PY_ALLOWED_MODULES,
  PY_MAX_SLEEP_SECONDS,
  PY_MAX_STATIC_PATHS,
  PY_SAFE_CALLBACK_BUILTINS,
  PY_SAFE_CALLBACK_SYMBOLS,
  type PyObjKind
} from './pelago-direct-python-allowlist'
import type { PyExpr, PyKwarg } from './pelago-direct-python-ast'

export type PythonReadAccessKind = 'read' | 'stat' | 'listdir' | 'zip' | 'xml' | 'image'
export type PythonScriptOpenTarget = { path: string; kind: PythonReadAccessKind }

export type ValInfo =
  | { kind: 'module'; mod: string }
  | { kind: 'mod_sym'; mod: string; sym: string }
  | { kind: 'obj'; objKind: PyObjKind; staticStrings?: string[]; isSeq?: boolean }
  | { kind: 'user_fn'; name: string }
  | { kind: 'lambda' }

export type CallCheckHost = {
  evalExpr: (expr: PyExpr, allowCallbackRef?: boolean) => ValInfo | null
  evalStaticStrings: (expr: PyExpr) => string[] | null
  addOpen: (paths: readonly string[], kind: PythonReadAccessKind) => boolean
  addDelete?: (paths: readonly string[]) => boolean
  markImport: () => void
  markXml: () => void
  useSleep: () => boolean
  userFns: ReadonlySet<string>
}

export const PY_OWN_DELETE_OS_SYMS: ReadonlySet<string> = new Set(['remove', 'unlink'])

/** A function handed to another one: whoever calls it, no check sees its arguments, so it must open nothing. */
export function evalCallback(expr: PyExpr, host: CallCheckHost): ValInfo | null {
  const found = host.evalExpr(expr, true)
  if (found?.kind === 'mod_sym') { return PY_SAFE_CALLBACK_SYMBOLS[found.mod]?.has(found.sym) ? found : null }
  return found?.kind === 'module' ? null : found
}

export const READ_MODES = new Set(['r', 'rb', 'rt'])
export const OPEN_KWARGS = new Set(['file', 'mode', 'encoding', 'errors', 'newline'])
const JSON_LOAD_KWARGS = new Set<string>()
const JSON_DUMPS_KWARGS = new Set(['ensure_ascii', 'indent', 'sort_keys', 'separators', 'allow_nan'])
const CSV_KWARGS = new Set([
  'delimiter', 'quotechar', 'quoting', 'skipinitialspace', 'strict', 'doublequote', 'escapechar', 'fieldnames', 'restkey', 'restval'
])
const OPENPYXL_KWARGS = new Set(['read_only', 'data_only', 'keep_links'])
const RE_PATTERN_FUNCS = new Set(['compile', 'search', 'match', 'fullmatch', 'split', 'findall', 'finditer', 'sub', 'subn'])
const XML_ENTITY_RE = /<!(?:DOCTYPE|ENTITY)\b/i

export function joinStaticPaths(baseList: readonly string[], partList: readonly string[]): string[] | null {
  const out: string[] = []
  for (const base of baseList) {
    for (const part of partList) {
      const isAbs = part.startsWith('/') || part.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(part)
      const joined = isAbs ? part : `${base.replace(/[\\/]+$/, '')}/${part.replace(/^[\\/]+/, '')}`
      out.push(joined)
      if (out.length > PY_MAX_STATIC_PATHS) { return null }
    }
  }
  return out
}

export function getKwarg(kwargs: readonly PyKwarg[], name: string): PyExpr | undefined {
  return kwargs.find((k) => k.name === name)?.value
}

export function hasDuplicateKwargs(kwargs: readonly PyKwarg[]): boolean {
  const seen = new Set<string>()
  for (const k of kwargs) {
    if (seen.has(k.name)) { return true }
    seen.add(k.name)
  }
  return false
}

export function validateReadOnlyOpenArgs(
  args: readonly PyExpr[],
  kwargs: readonly PyKwarg[],
  host: CallCheckHost,
  allowedKwargs: ReadonlySet<string>,
  hasPathArg: boolean
): string[] | null {
  if (hasDuplicateKwargs(kwargs) || kwargs.some((k) => !allowedKwargs.has(k.name))) { return null }
  let pathExpr: PyExpr | undefined
  let modeExpr: PyExpr | undefined
  if (hasPathArg) {
    if (args.length > 2) { return null }
    pathExpr = args[0] ?? getKwarg(kwargs, 'file')
    if (!pathExpr || (args[0] && getKwarg(kwargs, 'file'))) { return null }
    modeExpr = args[1] ?? getKwarg(kwargs, 'mode')
    if (args[1] && getKwarg(kwargs, 'mode')) { return null }
  } else {
    if (args.length > 1) { return null }
    modeExpr = args[0] ?? getKwarg(kwargs, 'mode')
    if (args[0] && getKwarg(kwargs, 'mode')) { return null }
  }
  if (modeExpr !== undefined && (modeExpr.kind !== 'str' || !READ_MODES.has(modeExpr.value))) { return null }
  for (const kw of kwargs) {
    if (kw.name !== 'file' && kw.name !== 'mode' && !host.evalExpr(kw.value)) { return null }
  }
  if (!hasPathArg) { return [] }
  return host.evalExpr(pathExpr!) ? host.evalStaticStrings(pathExpr!) : null
}

function checkFileOpeningModuleCall(
  mod: string,
  sym: string,
  args: readonly PyExpr[],
  kwargs: readonly PyKwarg[],
  host: CallCheckHost
): ValInfo | null | undefined {
  if (mod === 'io' && sym === 'open') {
    const paths = validateReadOnlyOpenArgs(args, kwargs, host, OPEN_KWARGS, true)
    return paths && host.addOpen(paths, 'read') ? { kind: 'obj', objKind: 'file' } : null
  }
  if (mod === 'pathlib' && sym === 'Path') {
    if (args.length < 1 || kwargs.length !== 0) { return null }
    let acc: string[] | null = null
    for (const a of args) {
      if (!host.evalExpr(a)) { return null }
      const strs = host.evalStaticStrings(a)
      if (!strs) { return null }
      acc = acc === null ? strs : joinStaticPaths(acc, strs)
      if (!acc) { return null }
    }
    return { kind: 'obj', objKind: 'path', staticStrings: acc ?? undefined }
  }
  if (mod === 'os.path') {
    if (sym === 'join') {
      if (args.length < 1 || kwargs.length !== 0) { return null }
      let acc: string[] | null = null
      for (const a of args) {
        if (!host.evalExpr(a)) { return null }
        const strs = host.evalStaticStrings(a)
        acc = strs ? (acc === null ? strs : joinStaticPaths(acc, strs)) : null
      }
      return { kind: 'obj', objKind: 'generic', ...(acc ? { staticStrings: acc } : {}), isSeq: true }
    }
    if (sym === 'exists' || sym === 'getsize' || sym === 'getmtime') {
      if (args.length !== 1 || kwargs.length !== 0 || !host.evalExpr(args[0]!)) { return null }
      const paths = host.evalStaticStrings(args[0]!)
      return paths && host.addOpen(paths, 'stat') ? { kind: 'obj', objKind: 'generic' } : null
    }
    for (const a of args) { if (!host.evalExpr(a)) { return null } }
    return kwargs.length === 0 ? { kind: 'obj', objKind: 'generic', isSeq: true } : null
  }
  if (mod === 'os') {
    if (sym === 'listdir') {
      if (args.length > 1 || kwargs.length !== 0) { return null }
      const paths = args.length === 0 ? ['.'] : host.evalExpr(args[0]!) ? host.evalStaticStrings(args[0]!) : null
      return paths && host.addOpen(paths, 'listdir') ? { kind: 'obj', objKind: 'generic', isSeq: true } : null
    }
    if ((sym === 'remove' || sym === 'unlink') && host.addDelete) {
      if (args.length > 1 || kwargs.some((k) => k.name !== 'path')) { return null }
      const pathExpr = args[0] ?? getKwarg(kwargs, 'path')
      if (!pathExpr || (args[0] && getKwarg(kwargs, 'path')) || !host.evalExpr(pathExpr)) { return null }
      const paths = host.evalStaticStrings(pathExpr)
      return paths && host.addDelete(paths) ? { kind: 'obj', objKind: 'generic' } : null
    }
    return sym === 'getcwd' && args.length === 0 && kwargs.length === 0
      ? { kind: 'obj', objKind: 'generic', isSeq: true }
      : null
  }
  if (mod === 'zipfile' && sym === 'ZipFile') {
    if (args.length < 1 || args.length > 2 || kwargs.some((k) => k.name !== 'file' && k.name !== 'mode')) { return null }
    const pathExpr = args[0] ?? getKwarg(kwargs, 'file')
    const modeExpr = args[1] ?? getKwarg(kwargs, 'mode')
    if (!pathExpr || (args[1] && getKwarg(kwargs, 'mode'))) { return null }
    if (modeExpr && (modeExpr.kind !== 'str' || modeExpr.value !== 'r')) { return null }
    if (!host.evalExpr(pathExpr)) { return null }
    const paths = host.evalStaticStrings(pathExpr)
    return paths && host.addOpen(paths, 'zip') ? { kind: 'obj', objKind: 'zipfile' } : null
  }
  if (mod === 'zipfile' && sym === 'is_zipfile') {
    if (args.length !== 1 || kwargs.length !== 0 || !host.evalExpr(args[0]!)) { return null }
    const paths = host.evalStaticStrings(args[0]!)
    return paths && host.addOpen(paths, 'stat') ? { kind: 'obj', objKind: 'generic' } : null
  }
  if (mod === 'xml.etree.ElementTree') {
    host.markXml()
    if (args.length !== 1 || kwargs.length !== 0 || !host.evalExpr(args[0]!)) { return null }
    if (sym === 'parse') {
      const paths = host.evalStaticStrings(args[0]!)
      return paths && host.addOpen(paths, 'xml') ? { kind: 'obj', objKind: 'et' } : null
    }
    if (sym === 'fromstring') {
      const strs = host.evalStaticStrings(args[0]!)
      return strs && strs.some((s) => XML_ENTITY_RE.test(s)) ? null : { kind: 'obj', objKind: 'et' }
    }
    return null
  }
  if (mod === 'docx' && sym === 'Document') {
    if (args.length !== 1 || kwargs.length !== 0 || !host.evalExpr(args[0]!)) { return null }
    const paths = host.evalStaticStrings(args[0]!)
    return paths && host.addOpen(paths, 'zip') ? { kind: 'obj', objKind: 'docx' } : null
  }
  if (mod === 'openpyxl' && sym === 'load_workbook') {
    if (args.length > 1 || kwargs.some((k) => k.name !== 'filename' && !OPENPYXL_KWARGS.has(k.name))) { return null }
    const pathExpr = args[0] ?? getKwarg(kwargs, 'filename')
    if (!pathExpr || (args[0] && getKwarg(kwargs, 'filename'))) { return null }
    const keepLinks = getKwarg(kwargs, 'keep_links')
    if (keepLinks && (keepLinks.kind !== 'bool' || keepLinks.value !== false)) { return null }
    for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
    if (!host.evalExpr(pathExpr)) { return null }
    const paths = host.evalStaticStrings(pathExpr)
    return paths && host.addOpen(paths, 'zip') ? { kind: 'obj', objKind: 'workbook' } : null
  }
  if (mod === 'PIL.Image' && sym === 'open') {
    if (args.length < 1 || args.length > 2 || kwargs.some((k) => k.name !== 'fp' && k.name !== 'mode')) { return null }
    const pathExpr = args[0] ?? getKwarg(kwargs, 'fp')
    const modeExpr = args[1] ?? getKwarg(kwargs, 'mode')
    if (!pathExpr || (modeExpr && (modeExpr.kind !== 'str' || modeExpr.value !== 'r'))) { return null }
    if (!host.evalExpr(pathExpr)) { return null }
    const paths = host.evalStaticStrings(pathExpr)
    return paths && host.addOpen(paths, 'image') ? { kind: 'obj', objKind: 'image' } : null
  }
  return undefined
}

/** Validates a call to an allowlisted module symbol (`mod.sym(...)` or `from mod import sym; sym(...)`). */
export function checkModuleSymbolCall(
  mod: string,
  sym: string,
  args: readonly PyExpr[],
  kwargs: readonly PyKwarg[],
  host: CallCheckHost
): ValInfo | null {
  const allowedDeleteSym = Boolean(host.addDelete) && mod === 'os' && PY_OWN_DELETE_OS_SYMS.has(sym)
  if (hasDuplicateKwargs(kwargs) || (!PY_ALLOWED_MODULES[mod]?.has(sym) && !allowedDeleteSym)) { return null }
  const fileCall = checkFileOpeningModuleCall(mod, sym, args, kwargs, host)
  if (fileCall !== undefined) { return fileCall }
  if (mod === 're' && RE_PATTERN_FUNCS.has(sym)) {
    const patExpr = args[0] ?? getKwarg(kwargs, 'pattern')
    const patterns = patExpr ? host.evalStaticStrings(patExpr) : null
    if (!patterns || !patterns.every(isSafeRegexPattern)) { return null }
    for (const a of args) { if (!host.evalExpr(a)) { return null } }
    for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
    return { kind: 'obj', objKind: 'generic' }
  }
  if (mod === 'json') {
    const allowedKw = sym === 'dumps' ? JSON_DUMPS_KWARGS : JSON_LOAD_KWARGS
    if (kwargs.some((k) => !allowedKw.has(k.name))) { return null }
    for (const a of args) { if (!host.evalExpr(a)) { return null } }
    for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
    return { kind: 'obj', objKind: 'generic' }
  }
  if (mod === 'csv') {
    if (kwargs.some((k) => !CSV_KWARGS.has(k.name))) { return null }
    for (const a of args) { if (!host.evalExpr(a)) { return null } }
    for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
    return { kind: 'obj', objKind: 'generic' }
  }
  if (mod === 'time' && sym === 'sleep') {
    if (args.length !== 1 || kwargs.length !== 0 || args[0]!.kind !== 'num') { return null }
    const sec = args[0]!.value
    return Number.isFinite(sec) && sec >= 0 && sec <= PY_MAX_SLEEP_SECONDS && host.useSleep()
      ? { kind: 'obj', objKind: 'generic' }
      : null
  }
  if (mod === 'collections' && sym === 'defaultdict') {
    if (args.length > 1 || kwargs.length !== 0) { return null }
    if (args[0] && !(args[0].kind === 'name' && PY_SAFE_CALLBACK_BUILTINS.has(args[0].id))) { return null }
    return { kind: 'obj', objKind: 'generic' }
  }
  if (mod === 'functools' && sym === 'reduce') {
    if (args.length < 2 || args.length > 3 || kwargs.length !== 0 || !evalCallback(args[0]!, host)) { return null }
    for (const a of args.slice(1)) { if (!host.evalExpr(a)) { return null } }
    return { kind: 'obj', objKind: 'generic' }
  }
  if (mod === 'hashlib') {
    for (const a of args) { if (!host.evalExpr(a)) { return null } }
    return kwargs.length === 0 ? { kind: 'obj', objKind: 'hash' } : null
  }
  for (const a of args) { if (!host.evalExpr(a)) { return null } }
  for (const k of kwargs) { if (!host.evalExpr(k.value)) { return null } }
  return { kind: 'obj', objKind: 'generic' }
}
