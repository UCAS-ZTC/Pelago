// Token-whitelist validator for `python -c` / `python3 -c` / `py -c` pure calculations, plus re-exports of the
// expanded read-only Python script inspector.
import { readdirSync } from 'node:fs'
export {
  inspectReadOnlyPythonSource,
  type ReadOnlyPythonSourceAnalysis
} from './pelago-direct-python-check'
export type {
  PythonReadAccessKind,
  PythonScriptOpenTarget
} from './pelago-direct-python-calls'

type PyTok = { kind: 'num' | 'str' | 'fstr' | 'ident' | 'kw' | 'op' | 'nl'; value: string }

const words = (s: string): Set<string> => new Set(s.split(' '))
const PY_KW = words('for in if elif else and or not is None True False lambda')
const PY_BUILTINS = words('print sum round max min len range sorted abs int float str zip enumerate list dict set tuple divmod any all map filter reversed bool')
const PY_ATTRS = words('items keys values append join split get strip lstrip rstrip lower upper replace count index sort reverse copy update add')
/** What the two modules bring; the same names on any other value do no harm. */
const PY_MODULE_ATTRS = words('ceil floor trunc sqrt exp log log2 log10 pow fabs fsum prod gcd lcm hypot fmod isclose isnan isinf pi e inf sin cos tan asin acos atan atan2 degrees radians date datetime timedelta today now fromisoformat strftime isoformat weekday isoweekday isocalendar toordinal days seconds total_seconds year month day hour minute')
const IMPORT_RE =
  /^\s*(?:import\s+((?:math|datetime)(?:\s+as\s+[a-z]\w*)?(?:\s*,\s*(?:math|datetime)(?:\s+as\s+[a-z]\w*)?)*)|from\s+(?:math|datetime)\s+import\s+([\w, ]+?))\s*(?:;|\r?\n|$)/i
/** Those two, and what they load themselves. */
const SHADOW_RE = /^(?:math|_?datetime|_pydatetime|time|_?operator|_strptime|locale|calendar|re)(?:\.|$)/i
const PY_TOK_RE =
  /[ \t]+|(\r?\n)|([fFrR]{0,2})(?!'''|""")('(?:\\[^\r\n]|[^'\\\r\n])*'|"(?:\\[^\r\n]|[^"\\\r\n])*")|((?:\d+(?:\.\d*)?|\.\d+)(?![A-Za-z0-9_]))|([A-Za-z_][A-Za-z0-9_]*)|(\/\/=|\*\*|\/\/|[=!<>+\-*/%]=|[+\-*/%<>=()[\]{},:;.])/y
const PY_PREFIX_RE = /^(?:|[fFrR]|[fF][rR]|[rR][fF])$/
const FSTR_SPEC_RE = /^[0-9,.%dfeg<>^+ ]*$/
const PY_CLOSE: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' }
const canBind = (n: string): boolean => !PY_BUILTINS.has(n)
const PY_MAX_RANGE = 10_000_000

function lexPy(src: string): PyTok[] | null {
  const out: PyTok[] = []
  for (let i = 0; i < src.length; ) {
    PY_TOK_RE.lastIndex = i
    const m = PY_TOK_RE.exec(src)
    if (!m) { return null }
    i = PY_TOK_RE.lastIndex
    if (m[1]) { out.push({ kind: 'nl', value: '\n' }) }
    else if (m[3]) {
      if (!PY_PREFIX_RE.test(m[2]!)) { return null }
      out.push({ kind: m[2]!.toLowerCase().includes('f') ? 'fstr' : 'str', value: m[3].slice(1, -1) })
    } else if (m[4]) {
      if (m[4].replace('.', '').length > 12) { return null }
      out.push({ kind: 'num', value: m[4] })
    } else if (m[5]) {
      if (m[5].includes('__')) { return null }
      out.push({ kind: PY_KW.has(m[5]) ? 'kw' : 'ident', value: m[5] })
    } else if (m[6]) { out.push({ kind: 'op', value: m[6] }) }
  }
  return out
}

function extractFStringExprs(raw: string): string[] | null {
  const exprs: string[] = []
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '}' || (raw[i] === '{' && raw[i + 1] === '{')) {
      if (raw[i] === '}' && raw[i + 1] !== '}') { return null }
      i += 1
      continue
    }
    if (raw[i] !== '{') { continue }
    let depth = 1, quote = '', colon = -1, j = i + 1
    for (; j < raw.length && depth > 0; j += 1) {
      const c = raw[j]!
      if (quote) { if (c === '\\') { j += 1 } else if (c === quote) { quote = '' } }
      else if (c === "'" || c === '"') { quote = c }
      else if ('{(['.includes(c)) { depth += 1 }
      else if ('})]'.includes(c) && (depth -= 1) === 0 && c !== '}') { return null }
      else if (c === ':' && depth === 1 && colon === -1) { colon = j }
    }
    if (depth !== 0) { return null }
    const expr = raw.slice(i + 1, colon === -1 ? j - 1 : colon).trim()
    if (!expr || (colon !== -1 && !FSTR_SPEC_RE.test(raw.slice(colon + 1, j - 1)))) { return null }
    exprs.push(expr)
    i = j - 1
  }
  return exprs
}

function readIdents(tokens: readonly PyTok[], start: number): { names: string[]; end: number } | null {
  const names: string[] = []
  let j = start
  while (tokens[j]?.kind === 'ident') {
    names.push(tokens[j++]!.value)
    if (tokens[j]?.value === ',') { j += 1 } else { break }
  }
  return names.length > 0 ? { names, end: j } : null
}

/** Adds the names that the code gives itself; false when a name of Python would be given away. */
function collectBindings(tokens: readonly PyTok[], defined: Set<string>): boolean {
  let depth = 0
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!, prev = tokens[i - 1]
    const atStart = !prev || prev.kind === 'nl' || prev.value === ';' || prev.value === ':'
    if (tok.kind === 'op' && '([{'.includes(tok.value)) { depth += 1 }
    else if (tok.kind === 'op' && ')]}'.includes(tok.value)) { if ((depth -= 1) < 0) { return false } }
    else if (tok.kind === 'kw' && (tok.value === 'for' || tok.value === 'lambda')) {
      const isFor = tok.value === 'for'
      const p = isFor && tokens[i + 1]?.value === '('
      const list = !isFor && tokens[i + 1]?.value === ':' ? { names: [], end: i + 1 } : readIdents(tokens, i + (p ? 2 : 1))
      const after = list ? list.end + (p ? 1 : 0) : -1
      if (!list || (p && tokens[list.end]?.value !== ')') || tokens[after]?.value !== (isFor ? 'in' : ':') || list.names.some((n) => !canBind(n))) {
        return false
      }
      list.names.forEach((n) => defined.add(n))
    } else if (depth === 0 && atStart && tok.kind === 'ident') {
      const list = readIdents(tokens, i)
      if (list && tokens[list.end]?.value === '=') {
        if (list.names.some((n) => !canBind(n))) { return false }
        list.names.forEach((n) => defined.add(n))
      }
    }
  }
  return depth === 0
}

function isSeqLiteralStart(tok: PyTok | undefined): boolean {
  return tok?.kind === 'str' || tok?.kind === 'fstr' || tok?.value === '[' || tok?.value === ']'
}

function checkPy(src: string, defined: Set<string>, pows: { n: number; seqMul: number }, depth: number): boolean {
  if (depth > 16) { return false }
  const tokens = lexPy(src)
  if (!tokens || tokens.length === 0 || !collectBindings(tokens, defined)) { return false }
  const seqVars = new Set<string>()
  const stack: string[] = []
  const parenSeqStack: boolean[] = []
  let lastClosedParenWasSeq = false
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    const prev = tokens[i - 1]
    const next = tokens[i + 1]
    if (stack.at(-1) === 'range') {
      const okInRange =
        (tok.kind === 'num' && Number(tok.value) <= PY_MAX_RANGE) ||
        (tok.kind === 'op' && (tok.value === ',' || tok.value === ')' || ((tok.value === '-' || tok.value === '+') && next?.kind === 'num')))
      if (!okInRange) { return false }
    }
    if (parenSeqStack.length > 0 && (tok.kind === 'str' || tok.kind === 'fstr' || tok.value === ',' || tok.value === '[')) {
      parenSeqStack[parenSeqStack.length - 1] = true
    }
    if (tok.kind === 'op') {
      // Shifting a number far to the left fills the memory at once.
      if (tok.value === '<' && next?.value === '<') { return false }
      if (tok.value === '=' && prev?.kind === 'ident') {
        for (let j = i + 1; j < tokens.length; j += 1) {
          const rhs = tokens[j]!
          if (rhs.kind === 'nl' || rhs.value === ';') { break }
          if (
            rhs.kind === 'str' ||
            rhs.kind === 'fstr' ||
            rhs.value === '[' ||
            rhs.value === ',' ||
            (rhs.kind === 'ident' && (seqVars.has(rhs.value) || rhs.value === 'list' || rhs.value === 'tuple' || rhs.value === 'str'))
          ) {
            seqVars.add(prev.value)
            break
          }
        }
      }
      if (tok.value === '*') {
        const leftSeq =
          isSeqLiteralStart(prev) ||
          (prev?.kind === 'ident' && seqVars.has(prev.value)) ||
          (prev?.value === ')' && lastClosedParenWasSeq)
        const rightSeq =
          isSeqLiteralStart(next) ||
          (next?.kind === 'ident' && seqVars.has(next.value)) ||
          next?.value === '('
        if (leftSeq || (rightSeq && next?.value !== '(')) {
          const countTok = leftSeq ? next : prev
          if ((pows.seqMul += 1) > 1 || countTok?.kind !== 'num' || Number(countTok.value) > 200) {
            return false
          }
        }
      }
      if (tok.value === '(') {
        stack.push(['print', 'range'].includes(prev?.value ?? '') ? prev!.value : '(')
        parenSeqStack.push(false)
        lastClosedParenWasSeq = false
      } else if (tok.value === '[' || tok.value === '{') {
        stack.push(tok.value)
        lastClosedParenWasSeq = false
      } else if (Object.hasOwn(PY_CLOSE, tok.value)) {
        const open = stack.pop()
        if (!open || (open !== PY_CLOSE[tok.value] && !(tok.value === ')' && (open === 'print' || open === 'range')))) { return false }
        lastClosedParenWasSeq = tok.value === ')' ? Boolean(parenSeqStack.pop()) : false
      } else if (tok.value === '**') {
        const j = i + (next?.value === '+' || next?.value === '-' ? 2 : 1)
        const exp = tokens[j]
        if ((pows.n += 1) > 2 || exp?.kind !== 'num' || Number(exp.value) > 64 || tokens[j + 1]?.value === '**') { return false }
        lastClosedParenWasSeq = false
      } else if (tok.value === '.') {
        const attr = tokens[++i]
        if (attr?.kind !== 'ident' || !(PY_ATTRS.has(attr.value) || PY_MODULE_ATTRS.has(attr.value))) { return false }
        lastClosedParenWasSeq = false
      } else {
        lastClosedParenWasSeq = false
      }
    } else if (tok.kind === 'fstr') {
      lastClosedParenWasSeq = false
      const exprs = extractFStringExprs(tok.value)
      if (!exprs || !exprs.every((e) => checkPy(e, new Set(defined), pows, depth + 1))) { return false }
    } else if (tok.kind === 'num') {
      lastClosedParenWasSeq = false
      if (stack.at(-1) === 'range' && Number(tok.value) > PY_MAX_RANGE) { return false }
    } else if (tok.kind === 'ident') {
      lastClosedParenWasSeq = false
      if (stack.length > 0 && next?.value === '=') {
        if (tok.value === 'file') { return false }
      } else if (!PY_BUILTINS.has(tok.value) && !defined.has(tok.value)) { return false }
    } else {
      lastClosedParenWasSeq = false
    }
  }
  return stack.length === 0
}

function isShadowed(folder: string | undefined, extraShadowNames?: readonly string[]): boolean {
  if (extraShadowNames?.some((name) => SHADOW_RE.test(name))) {
    return true
  }
  try {
    return folder === undefined || readdirSync(folder).some((name) => SHADOW_RE.test(name))
  } catch {
    return true
  }
}

/** Takes the imports off the start of the code; null when one brings a name that is not on the list. */
function takeImports(source: string, defined: Set<string>): { code: string; hasImport: boolean } | null {
  // Models write this where a statement does not fit.
  let code = source.replace(/__import__\((["'])(math|datetime)\1\)/g, (_all, _quote, name: string) => {
    defined.add(name)
    return name
  })
  let hasImport = code !== source
  for (let found = IMPORT_RE.exec(code); found; found = IMPORT_RE.exec(code)) {
    for (const item of (found[1] ?? found[2])!.split(',')) {
      const [name = '', as, alias = name] = item.trim().split(/\s+/)
      const isListed = found[1] !== undefined || PY_MODULE_ATTRS.has(name)
      if (!isListed || !canBind(alias) || !/^[a-z]\w*$/i.test(alias) || (as !== undefined && as !== 'as')) {
        return null
      }
      defined.add(alias)
    }
    code = code.slice(found[0].length)
    hasImport = true
  }
  return { code, hasImport }
}

const CMD_ENV_EXPANSION_RE = /%[A-Za-z_][A-Za-z0-9_]*%|![A-Za-z_][A-Za-z0-9_]*!/

/** `folder` is where the command runs; without it nothing may be imported. */
export function isPurePythonCalculation(
  source: string,
  folder?: string,
  extraShadowNames?: readonly string[]
): boolean {
  const defined = new Set<string>()
  const taken = takeImports(source, defined)
  if (!taken || (taken.hasImport && isShadowed(folder, extraShadowNames))) {
    return false
  }
  // A `python.bat` hands its words to cmd.exe once more, which reads these as command separators or env vars.
  return (
    !/[&|^]/.test(source) &&
    !CMD_ENV_EXPANSION_RE.test(source) &&
    checkPy(taken.code, defined, { n: 0, seqMul: 0 }, 0)
  )
}
