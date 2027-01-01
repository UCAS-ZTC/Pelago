// Cross-shell extraction & quoting-safety checks for read-only Python invocations (`-c`, heredoc, here-string).
import { isSafeSingleQuotedJsonPayload } from './pelago-direct-command-quotes'
import {
  isWinPs51QuoteDropSafe,
  startsProgramInCmd,
  textsStayHarmlessAsProgram
} from './pelago-direct-python-dropped-quotes'

export type PythonKnownShell = 'bash' | 'pwsh7' | 'powershell5' | 'cmd'

export type ExtractedPythonCommand = {
  /** Python binary token as invoked (e.g. `python`, `python3`, `py`). */
  binary: string
  /** Extracted Python source text. */
  code: string
  /** Shell quoting form used to carry the script. */
  quoting: 'double' | 'single' | 'heredoc' | 'herestring'
  /** True when outer single quotes contain inner double quotes (needs WinPS 5.1 + `.bat` shim safety checks). */
  hasInnerDoubleQuote: boolean
  /** True when source contains `&`, `|`, `^`, `<`, or `>` (unsafe if `python` resolves to a `.bat`/`.cmd` shim). */
  hasCmdMetachar: boolean
}

// Reject control chars (except tab/LF/CR), backticks, Unicode spaces, bidi controls,
// and smart/fullwidth quotes that shells treat as real delimiters or smuggling boundaries.
// Dash confusables (\u2013-\u2015) are rejected in the shell prefix (where PowerShell treats them as `-`),
// while ordinary Chinese em-dashes inside quoted Python strings remain valid.
const FORBIDDEN_SHELL_CHARS_RE =
  /(?![\t\n\r])\p{Cc}|[\x60\u0085\u00a0\u1680\u2000-\u200f\u2018-\u201f\u2028-\u202f\u2032-\u2033\u205f-\u206f\u3000\ufeff\uff02\uff07]/u
const DASH_CONFUSABLE_RE = /[\u2013-\u2015]/
const CMD_ENV_EXPANSION_RE = /%[A-Za-z_][A-Za-z0-9_]*%|![A-Za-z_][A-Za-z0-9_]*!/
const PY_BIN_C_RE = /^(python3?|py)(?:\.exe)?[ \t]+-c[ \t]+/i
const PY_HEREDOC_RE = /^(python3?|py)[ \t]+-[ \t]+<<[ \t]*'([A-Za-z_][A-Za-z0-9_-]{0,63})'[ \t]*\r?\n([\s\S]*)$/i
const MAX_PYTHON_CMD_LEN = 12_000

const PS_EXPOSED_FORBIDDEN_RE =
  /[;|&$\x60><(){}[\]~*?!^%'\r\n\u1680\u2000-\u200a\u2013-\u2015\u202f\u205f\u3000]/

/**
 * Verifies that `\"` inside outer double quotes stays balanced when PowerShell ignores `\`
 * and toggles quotes at every `"`, with zero shell metachars or flag tokens exposed outside quotes.
 */
function isDoubleQuotedEscapesSafeInPowerShell(rawQuoted: string): boolean {
  let psInDouble = false
  let exposed = ''
  const flush = (): boolean => {
    const trimmed = exposed.endsWith('\\') ? exposed.slice(0, -1) : exposed
    exposed = ''
    for (const word of trimmed.split(/\s+/).filter(Boolean)) {
      if (word.startsWith('-') || word.startsWith('@')) {
        return false
      }
    }
    return true
  }
  for (let i = 0; i < rawQuoted.length; i += 1) {
    const ch = rawQuoted[i]!
    if (ch === '"') {
      if (!psInDouble && !flush()) {
        return false
      }
      psInDouble = !psInDouble
      continue
    }
    if (!psInDouble) {
      if (PS_EXPOSED_FORBIDDEN_RE.test(ch)) {
        return false
      }
      exposed += ch
    }
  }
  return !psInDouble && flush()
}

function extractDoubleQuoted(binary: string, rest: string): ExtractedPythonCommand | null {
  if (!rest.startsWith('"') || !rest.endsWith('"') || rest.length < 2) {
    return null
  }
  const body = rest.slice(1, -1)
  let unescaped = ''
  let sawEscapedQuote = false
  // Reject `$`, unescaped `"`, `\\`, and `\` before newline; allow `\"` only when safe under PowerShell raw quotes.
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]!
    if (ch === '"' || ch === '$') {
      return null
    }
    if (ch === '\\') {
      const next = body[i + 1]
      if (next === undefined || next === '\\' || next === '$' || next === '\n' || next === '\r') {
        return null
      }
      if (next === '"') {
        sawEscapedQuote = true
        unescaped += '"'
        i += 1
        continue
      }
    }
    unescaped += ch
  }
  // Never allow `&` inside outer double quotes (keeps `python.bat` `&` command-separator attack blocked).
  if (unescaped.includes('&')) {
    return null
  }
  if (sawEscapedQuote) {
    if (/[<>|^]/.test(unescaped) || !isDoubleQuotedEscapesSafeInPowerShell(rest)) {
      return null
    }
  }
  return {
    binary,
    code: unescaped,
    quoting: 'double',
    hasInnerDoubleQuote: sawEscapedQuote,
    hasCmdMetachar: /[&|^<>]/.test(unescaped)
  }
}

/** Splits `python -c "<script>" '<pure-json>'` when a trailing single-quoted pure JSON argument is present. */
function splitDoubleQuotedScriptAndJsonArg(rest: string): { scriptPart: string; jsonArg: string } | null {
  if (!rest.startsWith('"') || !rest.endsWith("'")) {
    return null
  }
  let endScript = -1
  for (let i = 1; i < rest.length; i += 1) {
    if (rest[i] === '\\' && rest[i + 1] === '"') {
      i += 1
      continue
    }
    if (rest[i] === '"') {
      endScript = i
      break
    }
  }
  if (endScript === -1) {
    return null
  }
  const trailing = rest.slice(endScript + 1).trim()
  if (!trailing.startsWith("'") || !trailing.endsWith("'") || trailing.length < 4) {
    return null
  }
  const innerJson = trailing.slice(1, -1)
  if (!isSafeSingleQuotedJsonPayload(innerJson)) {
    return null
  }
  return { scriptPart: rest.slice(0, endScript + 1), jsonArg: innerJson }
}

function extractSingleQuoted(
  binary: string,
  rest: string,
  knownShell?: PythonKnownShell
): ExtractedPythonCommand | null {
  if (knownShell === 'cmd' || !rest.startsWith("'") || !rest.endsWith("'") || rest.length < 2) {
    return null
  }
  const body = rest.slice(1, -1)
  if (body.includes("'")) {
    return null
  }
  const hasInnerDoubleQuote = body.includes('"')
  if (knownShell === undefined && startsProgramInCmd(body)) {
    return null
  }
  if (!hasInnerDoubleQuote) {
    // Preserve strict cmd.exe `<`/`>` and `&` refusal for plain single-quoted `-c` scripts.
    if (/[<>]/.test(body) || body.includes('&')) {
      return null
    }
    return {
      binary,
      code: body,
      quoting: 'single',
      hasInnerDoubleQuote: false,
      hasCmdMetachar: /[&|^<>]/.test(body)
    }
  }
  // Single-quoted with inner `"..."` is valid in Bash & PowerShell 7; verify WinPS 5.1 quote-dropping cannot inject code.
  if (knownShell !== 'bash' && knownShell !== 'pwsh7' && !isWinPs51QuoteDropSafe(body)) {
    return null
  }
  if (knownShell !== 'bash' && knownShell !== 'pwsh7' && !textsStayHarmlessAsProgram(body)) {
    return null
  }
  return {
    binary,
    code: body,
    quoting: 'single',
    hasInnerDoubleQuote: true,
    hasCmdMetachar: /[&|^<>]/.test(body)
  }
}

function extractPowerShellHereString(
  binary: string,
  rest: string,
  platform?: NodeJS.Platform,
  knownShell?: PythonKnownShell
): ExtractedPythonCommand | null {
  if (platform === 'linux' || platform === 'darwin' || knownShell === 'bash' || knownShell === 'cmd') {
    return null
  }
  const open = /^@'[ \t]*\r?\n/.exec(rest)
  if (!open) {
    return null
  }
  const afterOpen = rest.slice(open[0].length)
  // PowerShell terminates a single-quoted here-string strictly at the first column-0 `'@`.
  const close = /(?:^|\r?\n)'@[ \t]*$/.exec(afterOpen)
  if (!close) {
    return null
  }
  const body = afterOpen.slice(0, close.index)
  // Ensure there is no earlier column-0 `'@` that would end the here-string prematurely.
  if (/(?:^|\r?\n)'@/.test(body)) {
    return null
  }
  if (knownShell !== 'pwsh7' && body.includes('"') && !textsStayHarmlessAsProgram(body)) {
    return null
  }
  return {
    binary,
    code: body,
    quoting: 'herestring',
    hasInnerDoubleQuote: body.includes('"'),
    hasCmdMetachar: /[&|^<>]/.test(body)
  }
}

function extractPosixHeredoc(
  trimmed: string,
  platform?: NodeJS.Platform,
  knownShell?: PythonKnownShell
): ExtractedPythonCommand | null {
  if (platform === 'win32' || knownShell === 'pwsh7' || knownShell === 'powershell5' || knownShell === 'cmd') {
    return null
  }
  const m = PY_HEREDOC_RE.exec(trimmed)
  if (!m) {
    return null
  }
  const binary = m[1]!.toLowerCase()
  const delim = m[2]!
  const lines = m[3]!.split('\n')
  const closeIdx = lines.findIndex((line) => line.replace(/\r$/, '') === delim)
  if (closeIdx === -1) {
    return null
  }
  // Reject any trailing commands after the closing delimiter line.
  const trailing = lines.slice(closeIdx + 1).join('\n').trim()
  if (trailing !== '') {
    return null
  }
  const body = lines.slice(0, closeIdx).join('\n')
  return {
    binary,
    code: body,
    quoting: 'heredoc',
    hasInnerDoubleQuote: body.includes('"'),
    hasCmdMetachar: /[&|^<>]/.test(body)
  }
}

/** Extracts Python source from a single vetted `-c`, POSIX `<<'EOF'` heredoc, or PowerShell `@'...'@` command. */
export function extractPythonCommand(
  command: string,
  options?: { platform?: NodeJS.Platform; knownShell?: PythonKnownShell }
): ExtractedPythonCommand | null {
  if (typeof command !== 'string') {
    return null
  }
  const trimmed = command.trim()
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_PYTHON_CMD_LEN ||
    FORBIDDEN_SHELL_CHARS_RE.test(trimmed) ||
    CMD_ENV_EXPANSION_RE.test(trimmed)
  ) {
    return null
  }
  const cMatch = PY_BIN_C_RE.exec(trimmed)
  if (cMatch) {
    if (DASH_CONFUSABLE_RE.test(cMatch[0])) { return null }
    const binary = cMatch[1]!.toLowerCase()
    const rest = trimmed.slice(cMatch[0].length)
    if (rest.startsWith('"')) {
      const splitJson = splitDoubleQuotedScriptAndJsonArg(rest)
      if (splitJson) {
        const extracted = extractDoubleQuoted(binary, splitJson.scriptPart)
        return extracted
          ? { ...extracted, code: extracted.code.replaceAll("'''%s'''", "'%s'"), hasCmdMetachar: true }
          : null
      }
      return extractDoubleQuoted(binary, rest)
    }
    if (rest.startsWith("'")) {
      return extractSingleQuoted(binary, rest, options?.knownShell)
    }
    if (rest.startsWith("@'")) {
      return extractPowerShellHereString(binary, rest, options?.platform, options?.knownShell)
    }
    return null
  }
  if (/^(?:python3?|py)[ \t]+-[ \t]+<</i.test(trimmed)) {
    return extractPosixHeredoc(trimmed, options?.platform, options?.knownShell)
  }
  return null
}
