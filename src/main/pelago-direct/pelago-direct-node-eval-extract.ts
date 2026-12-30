// Shell extractor and strict JS lexer for `node -e` / `node --eval` own-file delete inspection.
import { startsProgramInCmd } from './pelago-direct-python-dropped-quotes'
import type { PythonKnownShell } from './pelago-direct-python-extract'

const FORBIDDEN_SHELL_CHARS_RE =
  /(?![\t\n\r])\p{Cc}|[\x60\u0085\u00a0\u1680\u2000-\u200f\u2018-\u201f\u2028-\u202f\u2032-\u2033\u205f-\u206f\u3000\ufeff\uff02\uff07]/u
const DASH_CONFUSABLE_RE = /[\u2013-\u2015]/
const CMD_ENV_EXPANSION_RE = /%[A-Za-z_][A-Za-z0-9_]*%|![A-Za-z_][A-Za-z0-9_]*!/
const NODE_EVAL_RE = /^(node)(?:\.exe)?[ \t]+(?:-e|--eval)[ \t]+/i
const MAX_NODE_CMD_LEN = 8_000

export type ExtractedNodeEvalCommand = {
  binary: string
  code: string
  quoting: 'double' | 'single' | 'herestring'
  hasInnerDoubleQuote: boolean
  hasCmdMetachar: boolean
}

export type JsTok = { kind: 'ident' | 'str' | 'num' | 'op' | 'eof'; value: string }

/** Extracts JS code from a single vetted `node -e` / `node --eval` command; rejects WinPS 5.1 quote-dropping forms. */
export function extractNodeEvalCommand(
  command: string,
  options?: { platform?: NodeJS.Platform; knownShell?: PythonKnownShell }
): ExtractedNodeEvalCommand | null {
  if (typeof command !== 'string') { return null }
  const trimmed = command.trim()
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_NODE_CMD_LEN ||
    FORBIDDEN_SHELL_CHARS_RE.test(trimmed) ||
    CMD_ENV_EXPANSION_RE.test(trimmed)
  ) {
    return null
  }
  const m = NODE_EVAL_RE.exec(trimmed)
  if (!m || DASH_CONFUSABLE_RE.test(m[0])) { return null }
  const binary = m[1]!.toLowerCase()
  const rest = trimmed.slice(m[0].length)
  if (rest.startsWith('"') && rest.endsWith('"') && rest.length >= 2) {
    const body = rest.slice(1, -1)
    for (let i = 0; i < body.length; i += 1) {
      const ch = body[i]!
      if (ch === '"' || ch === '$') { return null }
      if (ch === '\\') {
        const next = body[i + 1]
        if (next === undefined || next === '"' || next === '\\' || next === '$' || next === '\n' || next === '\r') {
          return null
        }
      }
    }
    if (body.includes('&')) { return null }
    return { binary, code: body, quoting: 'double', hasInnerDoubleQuote: false, hasCmdMetachar: /[&|^<>]/.test(body) }
  }
  if (rest.startsWith("'") && rest.endsWith("'") && rest.length >= 2) {
    if (options?.knownShell === 'cmd') { return null }
    const body = rest.slice(1, -1)
    // WinPS 5.1 eats inner `"` inside `'...'` and cmd ignores `'`; never allow either for delete scripts.
    if (body.includes("'") || body.includes('"') || /[<>]/.test(body) || body.includes('&') || startsProgramInCmd(body)) {
      return null
    }
    return { binary, code: body, quoting: 'single', hasInnerDoubleQuote: false, hasCmdMetachar: /[&|^<>]/.test(body) }
  }
  if (rest.startsWith("@'")) {
    if (
      options?.platform === 'linux' ||
      options?.platform === 'darwin' ||
      options?.knownShell === 'bash' ||
      options?.knownShell === 'cmd'
    ) {
      return null
    }
    const open = /^@'[ \t]*\r?\n/.exec(rest)
    if (!open) { return null }
    const afterOpen = rest.slice(open[0].length)
    const close = /(?:^|\r?\n)'@[ \t]*$/.exec(afterOpen)
    if (!close) { return null }
    const body = afterOpen.slice(0, close.index)
    if (/(?:^|\r?\n)'@/.test(body) || body.includes('"')) { return null }
    return { binary, code: body, quoting: 'herestring', hasInnerDoubleQuote: false, hasCmdMetachar: /[&|^<>]/.test(body) }
  }
  return null
}

function decodeJsString(raw: string): string | null {
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i]!
    if (c !== '\\') { out += c; continue }
    const n = raw[++i]
    if (n === undefined) { return null }
    if (n === 'n') { out += '\n' }
    else if (n === 'r') { out += '\r' }
    else if (n === 't') { out += '\t' }
    else if (n === '\\') { out += '\\' }
    else if (n === "'") { out += "'" }
    else if (n === '"') { out += '"' }
    else if (n === '0' && !/^[0-9]/.test(raw.slice(i + 1))) { out += '\0' }
    else if (/[0-7\n\r]/.test(n)) { return null }
    else if (n === 'x' && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 1, i + 3))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(i + 1, i + 3), 16)); i += 2
    } else if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 1, i + 5))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(i + 1, i + 5), 16)); i += 4
    } else { return null }
  }
  return out
}

export function tokenizeJs(src: string): JsTok[] | null {
  if (/(?![\t\r\n])\p{Cc}|[\u0085\u2028\u2029]/u.test(src)) { return null }
  const out: JsTok[] = []
  for (let i = 0; i < src.length; ) {
    const ch = src[i]!
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') { i += 1; continue }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i)
      i = nl === -1 ? src.length : nl + 1
      continue
    }
    if (ch === "'" || ch === '"') {
      let j = i + 1
      while (j < src.length && src[j] !== ch) {
        if (src[j] === '\r' || src[j] === '\n') { return null }
        j += src[j] === '\\' ? 2 : 1
      }
      if (j >= src.length) { return null }
      const decoded = decodeJsString(src.slice(i + 1, j))
      if (decoded === null) { return null }
      out.push({ kind: 'str', value: decoded })
      i = j + 1
      continue
    }
    const numM = /^\d+(?:\.\d+)?(?![A-Za-z0-9_$])/.exec(src.slice(i))
    if (numM) { out.push({ kind: 'num', value: numM[0] }); i += numM[0].length; continue }
    const idM = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i))
    if (idM) { out.push({ kind: 'ident', value: idM[0] }); i += idM[0].length; continue }
    if (src.startsWith('=>', i) || src.startsWith('&&', i) || src.startsWith('||', i)) {
      out.push({ kind: 'op', value: src.slice(i, i + 2) }); i += 2; continue
    }
    if ('(){}[],.;:+!'.includes(ch) || ch === '=') {
      if (ch === '=' && src[i + 1] === '=') { return null }
      out.push({ kind: 'op', value: ch }); i += 1; continue
    }
    return null
  }
  out.push({ kind: 'eof', value: '' })
  return out
}

export const MAX_NODE_DELETE_PATHS = 64

export type NodeBinding =
  | { kind: 'fs' }
  | { kind: 'path' }
  | { kind: 'fs_fn'; name: 'unlinkSync' | 'rmSync' | 'existsSync' }
  | { kind: 'path_join' }
  | { kind: 'str'; values: string[] }
  | { kind: 'opaque' }

export const JS_BLOCKED_NAMES = new Set([
  'eval', 'Function', 'process', 'global', 'globalThis', 'Buffer', 'Proxy', 'Reflect',
  'require', 'module', 'exports', '__dirname', '__filename', 'constructor', 'prototype', '__proto__',
  'let', 'var', 'function', 'class', 'import', 'export', 'new', 'this', 'with', 'delete', 'while', 'do'
])

export const FS_ALLOWED_FNS = new Set<'unlinkSync' | 'rmSync' | 'existsSync'>([
  'unlinkSync',
  'rmSync',
  'existsSync'
])

export function joinAllNodePaths(bases: readonly string[], parts: readonly string[]): string[] | null {
  const out: string[] = []
  for (const b of bases) {
    for (const p of parts) {
      const isAbs = p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(p)
      out.push(isAbs ? p : `${b.replace(/[\\/]+$/, '')}/${p.replace(/^[\\/]+/, '')}`)
      if (out.length > MAX_NODE_DELETE_PATHS) { return null }
    }
  }
  return out
}
