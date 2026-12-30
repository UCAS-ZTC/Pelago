// Commands that only calculate (PowerShell and `python -c`): every single word and sign has to be on a list, and no
// combination of them reaches a file, a program or the network, in PowerShell and in Bash alike. A command that starts
// a shell of its own is not looked into: how the outer shell hands the quotes over is not certain.
import { resolve } from 'node:path'
import { isPurePythonCalculation } from './pelago-direct-pure-python'

type PsTok = { kind: 'num' | 'sstr' | 'dstr' | 'var' | 'ident' | 'switch' | 'ok' | 'op' | 'nl'; value: string }

const words = (s: string): Set<string> => new Set(s.split(' '))
// Reject backticks, control chars (except tab/LF/CR), Unicode spaces, bidi controls, dash confusables,
// and curly/smart/fullwidth quotes (PowerShell treats \u2018-\u201f as real string delimiters).
const FORBIDDEN_RE =
  /(?![\t\n\r])\p{Cc}|[\x60\u00a0\u1680\u2000-\u200f\u2013-\u2015\u2018-\u201f\u2028-\u202f\u2032-\u2033\u205f-\u206f\u3000\ufeff\uff02\uff07]/u
const PYTHON_C_RE = /^(?:python3?|py)(?:\.exe)?\s+-c\s+/

const PS_BUILTINS = words('_ true false null')
const PS_BLOCKED = words('executioncontext pshome host pscmdlet profile args input error home pwd myinvocation psboundparameters psscriptroot pscommandpath psversiontable psedition pid shellid stacktrace matches this ofs psdefaultparametervalues outputencoding lastexitcode')
const PS_PIPE_CMDS = words('measure-object foreach-object % where-object ? sort-object select-object group-object write-output')
const PS_BARE = new Set([...PS_PIPE_CMDS, 'if', 'elseif', 'else', 'foreach', 'in'])
const PS_SWITCHES = words('-eq -ne -gt -ge -lt -le -and -or -not -f -sum -average -maximum -minimum -property -descending -unique -first -last -skip -expandproperty -noenumerate')
const PS_MEMBERS = words('sum average count maximum minimum length keys values key value name group add tostring getenumerator')
const PS_MATH = words('abs round floor ceiling truncate max min sqrt pow log log10 exp sin cos tan sign pi e')
const PS_PROP_CMDS = words('select-object sort-object measure-object group-object')
const PS_OPEN_RE = /^(?:@\{|\{|@\(|(?:\$\()|\(|\[)$/
/** Where a new command may start, in PowerShell or in Bash. */
const PS_START = new Set(['\n', ';', '(', '{', '$(', '@(', '@{', '!', '}'])
/** Bash runs a quoted word at the start as a program: `'rm' -f 'x'` is only text for PowerShell. The rules do not
 *  always know the shell, so such a text has to be one that names no program and no file. */
const NAMES_A_PROGRAM_RE = /^[\x21-\x39\x3b\x3c\x3e-\x7a\x7c-\x7e]+$|[\\/]/
const PS_MAX_RANGE = 1_000_000
const PS_BAD_TWO_RE = /^(?:--|\|\||&&|::)/
const PS_SINGLE_RE = /'(?:''|[^'])*'/y
const PS_VAR_RE = /\$([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_:])(?:\.([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_]))?/y
const PS_TOK_RE =
  /[ \t]+|(\r?\n)|('(?:''|[^'])*')|\[math\]::([A-Za-z_][A-Za-z0-9_]*)|\[(int|long|double|decimal|string)\](?!::)|\.([A-Za-z_][A-Za-z0-9_]*)|\$([A-Za-z_][A-Za-z0-9_]*)(?![A-Za-z0-9_:])|(\d+(?:\.(?!\.)\d+)?(?![A-Za-z0-9_]))|(-[A-Za-z]+)|([A-Za-z_][A-Za-z0-9_-]*)|(\+=|-=|\.\.|@\{|@\(|(?:\$\()|[+\-*/%=()[\]{},;|!?])/iy

const hasForbidden = (s: string): boolean => s.length === 0 || s.length > 6000 || FORBIDDEN_RE.test(s)

const PS_STRING_CMD_UNSAFE_RE = /[&|<>^!]|%[A-Za-z_][A-Za-z0-9_]*%/

/** The code behind `-c`. Windows PowerShell drops double quotes inside single ones, which turns text into code. */
function quotedCode(rest: string): { code: string; singleQuoted: boolean } | null {
  const code = /^'([^'"\\]*)'$|^"([^"$\\]*(?:\\[nt][^"$\\]*)*)"$/.exec(rest.trim())
  if (!code) { return null }
  return code[1] !== undefined
    ? { code: code[1], singleQuoted: true }
    : { code: code[2]!, singleQuoted: false }
}

function scanPsDelimited(src: string, start: number, subexpr: boolean, depth: number): number {
  if (depth > 16) { return -1 }
  let parens = 1
  for (let i = start + (subexpr ? 2 : 1); i < src.length; i += 1) {
    const ch = src[i]!
    if (!subexpr) {
      if (ch === '"') { if (src[i + 1] === '"') { i += 1 } else { return i + 1 } }
      else if (ch === '$' && src[i + 1] === '(' && (i = scanPsDelimited(src, i, true, depth + 1) - 1) < 0) { return -1 }
    } else if (ch === "'") {
      PS_SINGLE_RE.lastIndex = i
      if (!PS_SINGLE_RE.test(src)) { return -1 }
      i = PS_SINGLE_RE.lastIndex - 1
    } else if (ch === '"') { if ((i = scanPsDelimited(src, i, false, depth + 1) - 1) < 0) { return -1 } }
    else if (ch === '(') { parens += 1 }
    else if (ch === ')' && (parens -= 1) === 0) { return i + 1 }
  }
  return -1
}

function lexPs(src: string): PsTok[] | null {
  const out: PsTok[] = []
  for (let i = 0; i < src.length; ) {
    if (src[i] === '"') {
      const e = scanPsDelimited(src, i, false, 0)
      if (e < 0) { return null }
      out.push({ kind: 'dstr', value: src.slice(i + 1, e - 1) })
      i = e
      continue
    }
    if (PS_BAD_TWO_RE.test(src.slice(i, i + 2))) { return null }
    PS_TOK_RE.lastIndex = i
    const m = PS_TOK_RE.exec(src)
    if (!m) { return null }
    const prevCh = src[i - 1] ?? ''
    i = PS_TOK_RE.lastIndex
    if (m[1]) { out.push({ kind: 'nl', value: '\n' }) }
    else if (m[2]) { out.push({ kind: 'sstr', value: m[2].slice(1, -1) }) }
    else if (m[3]) { if (!PS_MATH.has(m[3].toLowerCase())) { return null } out.push({ kind: 'ok', value: '' }) }
    else if (m[4]) { out.push({ kind: 'ok', value: '' }) }
    else if (m[5]) {
      // Dot must attach directly to the prior token (prevents `. script.ps1` dot-sourcing).
      if (!/[A-Za-z0-9_)\]"']/.test(prevCh) || !PS_MEMBERS.has(m[5].toLowerCase())) { return null }
      out.push({ kind: 'ok', value: '' })
    } else if (m[6]) { out.push({ kind: 'var', value: m[6].toLowerCase() }) }
    else if (m[7]) { if (m[7].replace('.', '').length > 12) { return null } out.push({ kind: 'num', value: m[7] }) }
    else if (m[8]) {
      const sw = m[8].toLowerCase()
      if ((prevCh && !/[\s({[;|,=]/.test(prevCh)) || !PS_SWITCHES.has(sw)) { return null }
      out.push({ kind: 'switch', value: sw })
    } else if (m[9]) { out.push({ kind: 'ident', value: m[9].toLowerCase() }) }
    else if (m[10]) { out.push({ kind: 'op', value: m[10] }) }
  }
  return out
}

/** The plain text around the values in a double-quoted string; null when something in it is more than a value. */
function readPsDouble(raw: string, assigned: Set<string>, depth: number): string | null {
  let text = ''
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '"' && raw[i + 1] === '"') { i += 1; continue }
    if (raw[i] !== '$') { text += raw[i]; continue }
    if (raw[i + 1] === '(') {
      const e = scanPsDelimited(raw, i, true, depth + 1)
      if (e < 0 || !checkPs(raw.slice(i + 2, e - 1), new Set(assigned), depth + 1)) { return null }
      i = e - 1
      continue
    }
    PS_VAR_RE.lastIndex = i
    const vm = PS_VAR_RE.exec(raw)
    if (!vm) { return null }
    const name = vm[1]!.toLowerCase()
    if (PS_BLOCKED.has(name) || (!PS_BUILTINS.has(name) && !assigned.has(name))) { return null }
    if (vm[2] && !PS_MEMBERS.has(vm[2].toLowerCase())) { return null }
    i = PS_VAR_RE.lastIndex - 1
  }
  return text
}

function checkPs(src: string, assigned: Set<string>, depth: number): boolean {
  if (depth > 16) { return false }
  const tokens = lexPs(src)
  if (!tokens || tokens.length === 0) { return false }
  const stack: string[] = []
  const hashKeys = new Set<string>()
  const seqVars = new Set<string>()
  let propStage = false, expectProp = false, expectInt = false, strRepeats = 0, lastClosed = ''
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i]!, prev = tokens[i - 1], next = tokens[i + 1]
    if (t.kind === 'sstr' || t.kind === 'dstr') {
      // Adjacent quoted strings concatenate in Bash (`""'sh'`) without whitespace or operator.
      if (prev?.kind === 'sstr' || prev?.kind === 'dstr') { return false }
      const text = t.kind === 'sstr' ? t.value : readPsDouble(t.value, assigned, depth)
      // A variable is empty in Bash, so the text behind it would be the command there.
      if (text === null || prev?.kind === 'var' || PS_STRING_CMD_UNSAFE_RE.test(text)) { return false }
      const isCall = prev?.value === '(' && tokens[i - 2]?.kind === 'ok'
      const starts = !prev || (PS_START.has(prev.value) && !isCall)
      if (starts && (text === '' || NAMES_A_PROGRAM_RE.test(text))) { return false }
      if (propStage) { return false }
      lastClosed = ''
      continue
    }
    if (t.kind === 'op' && (t.value === '=' || t.value === '+=' || t.value === '-=')) {
      const validLhs =
        prev?.kind === 'var' ||
        prev?.value === ']' ||
        (t.value === '=' && stack.at(-1) === '@{' && (prev?.kind === 'num' || (prev?.kind === 'ident' && hashKeys.has(prev.value))))
      if (!validLhs) { return false }
      if (prev?.kind === 'var') {
        // Mark variable as sequence/string if RHS statement contains a string literal, `@(`, or sequence var.
        for (let j = i + 1; j < tokens.length; j += 1) {
          const rhs = tokens[j]!
          if (rhs.kind === 'nl' || rhs.value === ';' || rhs.value === '|') { break }
          if (rhs.kind === 'sstr' || rhs.kind === 'dstr' || rhs.value === '@(' || (rhs.kind === 'var' && seqVars.has(rhs.value))) {
            seqVars.add(prev.value)
            break
          }
        }
      }
    }
    if (t.kind === 'op' && t.value === '..') {
      const leftOk = prev?.kind === 'num' && Number(prev.value) <= PS_MAX_RANGE
      const rightNum = next?.value === '-' ? tokens[i + 2] : next
      const rightOk = rightNum?.kind === 'num' && Number(rightNum.value) <= PS_MAX_RANGE
      if (!leftOk || !rightOk) { return false }
    }
    if (t.kind === 'op' && t.value === '*') {
      const leftSeq =
        prev?.kind === 'sstr' ||
        prev?.kind === 'dstr' ||
        (prev?.kind === 'var' && seqVars.has(prev.value)) ||
        (prev?.value === ')' && lastClosed === '@(')
      const rightSeq =
        next?.kind === 'sstr' ||
        next?.kind === 'dstr' ||
        next?.value === '@(' ||
        (next?.kind === 'var' && seqVars.has(next.value))
      if (leftSeq || rightSeq) {
        const countTok = leftSeq ? next : prev
        if ((strRepeats += 1) > 1 || countTok?.kind !== 'num' || Number(countTok.value) > 200) {
          return false
        }
      }
    }
    if (t.kind === 'nl' || (t.kind === 'op' && ';|)}'.includes(t.value))) {
      propStage = expectProp = expectInt = false
      if (t.value === '|' && !PS_PIPE_CMDS.has(next?.value ?? '')) { return false }
      if (t.value === ')' || t.value === '}') {
        const o = stack.pop()
        if ((t.value === '}' && o !== '{' && o !== '@{') || (t.value === ')' && o !== '(' && o !== '@(' && o !== '$(')) { return false }
        lastClosed = o ?? ''
      } else {
        lastClosed = ''
      }
    } else if (t.kind === 'op' && PS_OPEN_RE.test(t.value)) {
      if (propStage) { return false }
      stack.push(t.value)
      lastClosed = ''
    } else if (t.kind === 'op' && t.value === ']') {
      if (stack.pop() !== '[') { return false }
      lastClosed = '['
    } else {
      lastClosed = ''
      if (t.kind === 'var') {
        if (PS_BLOCKED.has(t.value)) { return false }
        const isDef = next?.value === '=' || (tokens[i - 2]?.value === 'foreach' && prev?.value === '(' && next?.value === 'in')
        if (isDef) { if (PS_BUILTINS.has(t.value)) { return false } assigned.add(t.value) }
        else if (!PS_BUILTINS.has(t.value) && !assigned.has(t.value)) { return false }
      } else if (t.kind === 'op' && (t.value === '%' || t.value === '?')) {
        if ((t.value === '?' || !prev || prev.kind === 'nl' || ';|({'.includes(prev.value)) && next?.value !== '{') { return false }
      } else if (t.kind === 'switch') {
        expectProp = t.value === '-property' || t.value === '-expandproperty'
        expectInt = t.value === '-first' || t.value === '-last' || t.value === '-skip'
      } else if (propStage) {
        if (expectInt) { if (t.kind !== 'num') { return false } expectInt = false }
        else if (!expectProp || (t.value !== ',' && !(t.kind === 'ident' && (PS_MEMBERS.has(t.value) || hashKeys.has(t.value))))) { return false }
      } else if (t.kind === 'ident') {
        if (t.value === 'foreach-object' || t.value === 'where-object') { if (next?.value !== '{') { return false } }
        else if (PS_PROP_CMDS.has(t.value)) { propStage = true }
        else if (stack.at(-1) === '@{' && next?.value === '=' && (prev?.value === '@{' || prev?.value === ';' || prev?.kind === 'nl')) { hashKeys.add(t.value) }
        else if (!PS_BARE.has(t.value)) { return false }
      }
    }
  }
  return stack.length === 0
}

/** True only when every token of `command` belongs to the PowerShell or Python `-c` calculation allowlist. `home` and
 *  `cwd` say where it runs; Python code that imports `math` is let through only when that is known. */
export function isPureCalculation(
  command: string,
  home?: string,
  cwd?: string,
  extraShadowNames?: readonly string[]
): boolean {
  if (typeof command !== 'string') { return false }
  const trimmed = command.trim()
  if (hasForbidden(trimmed)) { return false }
  const python = PYTHON_C_RE.exec(trimmed)
  if (python) {
    const parsed = quotedCode(trimmed.slice(python[0].length))
    // cmd.exe ignores single quotes, so `<` or `>` inside `'...'` performs file redirection there.
    if (!parsed || (parsed.singleQuoted && /[<>]/.test(parsed.code))) { return false }
    return isPurePythonCalculation(
      parsed.code,
      home ? resolve(home, cwd?.trim() || '.') : undefined,
      extraShadowNames
    )
  }
  return checkPs(trimmed, new Set(), 0)
}

const NODE_CODE_RE = /^\s*node(?:\.exe)?\s+(?:-e|-p|-pe|--eval|--print)[\s=]/i
/** Code that wants more than numbers is not told to go elsewhere; the owner is asked about it. */
const NODE_WANTS_MORE_RE = /\b(?:require|import|process|fetch|global\w*|child_process|fs|Function|eval|constructor|Bun|Deno)\b/

/** A sum worked out with `node -e`: nothing is run, and the model is told of the ways that nobody is asked about. */
export function nodeSumRedirectReason(command: string): string | null {
  return NODE_CODE_RE.test(command) && /\d/.test(command) && !NODE_WANTS_MORE_RE.test(command)
    ? 'Nothing was run. A sum needs no owner approval in PowerShell, as in `[math]::Ceiling(12*1.3) + 7`, or as `python -c "import math; print(math.ceil(12*1.3))"`. Write it in one of these, as one command by itself. A node script asks the owner.'
    : null
}
