// 100% ASCII-safe opener/closer scanners for leaked DeepSeek DSML / special-token & Qwen tool blocks (W1-02).

export type LeakedBlockKind = 'dsml' | 'dsml-invoke' | 'ds-calls' | 'ds-call' | 'tool-call'

export const LEAK_BARS_PATTERN = '[|\\uFF5C]'
export const LEAK_OPEN_PATTERN = '[<\\uFF1C]'
export const LEAK_CLOSE_PATTERN = '[>\\uFF1E]'
export const LEAK_SEP_PATTERN = '[\\u2581_]'

export function buildDsmlTagPattern(closing: boolean, name: string): string {
  return `${LEAK_OPEN_PATTERN}\\s*${closing ? '/\\s*' : ''}${LEAK_BARS_PATTERN}[|\\uFF5C\\s]*DSML[|\\uFF5C\\s]*${LEAK_BARS_PATTERN}\\s*${name}`
}

const DSML_CALLS_CLOSE_RE = new RegExp(`${buildDsmlTagPattern(true, '(?:function_)?calls')}\\s*${LEAK_CLOSE_PATTERN}`)
const DSML_INVOKE_CLOSE_RE = new RegExp(`${buildDsmlTagPattern(true, 'invoke')}\\s*${LEAK_CLOSE_PATTERN}`)
const FENCED_JSON_OPEN_RE = /^```(?:json|jsonc|json5)?[ \t]*\r?\n/i
const DS_CALLS_END_RE = new RegExp(
  `${LEAK_OPEN_PATTERN}\\s*${LEAK_BARS_PATTERN}\\s*tool${LEAK_SEP_PATTERN}calls${LEAK_SEP_PATTERN}end\\s*${LEAK_BARS_PATTERN}\\s*${LEAK_CLOSE_PATTERN}`
)
const DS_CALL_END_RE = new RegExp(
  `${LEAK_OPEN_PATTERN}\\s*${LEAK_BARS_PATTERN}\\s*tool${LEAK_SEP_PATTERN}call${LEAK_SEP_PATTERN}end\\s*${LEAK_BARS_PATTERN}\\s*${LEAK_CLOSE_PATTERN}`
)
export const TOOL_CALL_OPEN_RE = new RegExp(`^${LEAK_OPEN_PATTERN}\\s*tool_call\\s*${LEAK_CLOSE_PATTERN}`, 'i')
const TOOL_CALL_CLOSE_RE = new RegExp(`${LEAK_OPEN_PATTERN}\\s*/\\s*tool_call\\s*${LEAK_CLOSE_PATTERN}`, 'i')
export const TOOL_CALL_CLOSE_END_RE = new RegExp(`${LEAK_OPEN_PATTERN}\\s*/\\s*tool_call\\s*${LEAK_CLOSE_PATTERN}$`, 'i')
const ORPHAN_TOOL_CALL_CLOSE_RE = new RegExp(`^\\s*${LEAK_OPEN_PATTERN}\\s*/\\s*tool_call\\s*${LEAK_CLOSE_PATTERN}`, 'i')
const QWEN_PARAM_OPEN_RE = new RegExp(`^${LEAK_OPEN_PATTERN}\\s*parameter(?:\\s*=|\\s+name\\s*=)`, 'i')
const QWEN_PARAM_CLOSE_RE = new RegExp(`${LEAK_OPEN_PATTERN}\\s*/\\s*parameter\\s*${LEAK_CLOSE_PATTERN}`, 'i')

const OPENER_MAX_CHARS = 64
const DSML_KEYWORDS = ['calls', 'function_calls', 'invoke']
const DS_TOKEN_KEYWORDS = ['tool_calls_begin', 'tool_call_begin']

const isBar = (c: string): boolean => c === '|' || c === '\uFF5C'
const isSpace = (c: string): boolean => c === ' ' || c === '\t' || c === '\n' || c === '\r'
const isCloseBracket = (c: string): boolean => c === '>' || c === '\uFF1E'

function matchDsmlOpener(chars: readonly string[]): {
  kind?: 'dsml' | 'dsml-invoke'
  full: boolean
  partial: boolean
} {
  let i = 1
  while (i < chars.length && isSpace(chars[i]!)) { i += 1 }
  let bars = 0
  while (i < chars.length && (isBar(chars[i]!) || isSpace(chars[i]!))) {
    if (isBar(chars[i]!)) { bars += 1 }
    i += 1
  }
  if (i === chars.length) { return { full: false, partial: chars.length < OPENER_MAX_CHARS } }
  if (bars === 0) { return { full: false, partial: false } }
  for (const ch of 'DSML') {
    if (i === chars.length) { return { full: false, partial: true } }
    if (chars[i] !== ch) { return { full: false, partial: false } }
    i += 1
  }
  bars = 0
  while (i < chars.length && (isBar(chars[i]!) || isSpace(chars[i]!))) {
    if (isBar(chars[i]!)) { bars += 1 }
    i += 1
  }
  if (i === chars.length) { return { full: false, partial: true } }
  if (bars === 0) { return { full: false, partial: false } }
  const rest = chars.slice(i).join('')
  for (const kw of DSML_KEYWORDS) {
    if (rest.startsWith(kw)) {
      return { kind: kw === 'invoke' ? 'dsml-invoke' : 'dsml', full: true, partial: false }
    }
  }
  if (DSML_KEYWORDS.some((kw) => kw.startsWith(rest))) { return { full: false, partial: true } }
  return { full: false, partial: false }
}

function matchDsTokenOpener(
  chars: readonly string[]
): { kind?: 'ds-calls' | 'ds-call'; full: boolean; partial: boolean } {
  let i = 1
  while (i < chars.length && isSpace(chars[i]!)) { i += 1 }
  if (i === chars.length) { return { full: false, partial: chars.length < OPENER_MAX_CHARS } }
  if (!isBar(chars[i]!)) { return { full: false, partial: false } }
  i += 1
  while (i < chars.length && isSpace(chars[i]!)) { i += 1 }
  if (i === chars.length) { return { full: false, partial: chars.length < OPENER_MAX_CHARS } }
  let norm = ''
  while (i < chars.length && !isBar(chars[i]!) && !isSpace(chars[i]!) && norm.length < 24) {
    norm += chars[i] === '\u2581' ? '_' : chars[i]!
    i += 1
  }
  const exact = DS_TOKEN_KEYWORDS.find((kw) => kw === norm)
  if (!exact) {
    return i === chars.length && DS_TOKEN_KEYWORDS.some((kw) => kw.startsWith(norm))
      ? { full: false, partial: chars.length < OPENER_MAX_CHARS }
      : { full: false, partial: false }
  }
  while (i < chars.length && isSpace(chars[i]!)) { i += 1 }
  if (i === chars.length) { return { full: false, partial: chars.length < OPENER_MAX_CHARS } }
  if (!isBar(chars[i]!)) { return { full: false, partial: false } }
  i += 1
  while (i < chars.length && isSpace(chars[i]!)) { i += 1 }
  if (i === chars.length) { return { full: false, partial: chars.length < OPENER_MAX_CHARS } }
  if (!isCloseBracket(chars[i]!)) { return { full: false, partial: false } }
  return { kind: exact === 'tool_calls_begin' ? 'ds-calls' : 'ds-call', full: true, partial: false }
}

function matchToolCallOpener(chars: readonly string[]): { full: boolean; partial: boolean } {
  let i = 1
  while (i < chars.length && isSpace(chars[i]!)) { i += 1 }
  if (i === chars.length) { return { full: false, partial: chars.length < OPENER_MAX_CHARS } }
  for (const ch of 'tool_call') {
    if (i === chars.length) { return { full: false, partial: chars.length < OPENER_MAX_CHARS } }
    if (chars[i]!.toLowerCase() !== ch) { return { full: false, partial: false } }
    i += 1
  }
  while (i < chars.length && isSpace(chars[i]!)) { i += 1 }
  if (i === chars.length) { return { full: false, partial: chars.length < OPENER_MAX_CHARS } }
  return { full: isCloseBracket(chars[i]!), partial: false }
}

export function matchLeakedToolOpenerAt(
  text: string,
  at: number
): { kind?: LeakedBlockKind; full: boolean; partial: boolean } {
  const chars = Array.from(text.slice(at, at + OPENER_MAX_CHARS + 2))
  const d = matchDsmlOpener(chars)
  if (d.full) { return { kind: d.kind, full: true, partial: false } }
  const t = matchDsTokenOpener(chars)
  if (t.full) { return { kind: t.kind, full: true, partial: false } }
  const q = matchToolCallOpener(chars)
  if (q.full) { return { kind: 'tool-call', full: true, partial: false } }
  return { full: false, partial: d.partial || t.partial || q.partial }
}

export function scanLeakedToolOpener(text: string): {
  start: number
  kind?: LeakedBlockKind
  full: boolean
} {
  for (let off = 0; off < text.length; ) {
    const a = text.indexOf('<', off)
    const b = text.indexOf('\uFF1C', off)
    const at = a === -1 ? b : b === -1 ? a : Math.min(a, b)
    if (at === -1) {
      return { start: -1, full: false }
    }
    const matched = matchLeakedToolOpenerAt(text, at)
    if (matched.full) { return { start: at, kind: matched.kind, full: true } }
    if (matched.partial) { return { start: at, full: false } }
    off = at + 1
  }
  return { start: -1, full: false }
}

export function matchOrphanToolCallClose(text: string): { n: number; partial: boolean } {
  const m = ORPHAN_TOOL_CALL_CLOSE_RE.exec(text)
  if (m) {
    return { n: m[0].length, partial: false }
  }
  const trimmed = text.replace(/^[ \t\r\n]+/, '')
  if (!trimmed) {
    return { n: 0, partial: false }
  }
  const norm = trimmed.toLowerCase().replace(/\uFF1C/g, '<').replace(/[ \t]/g, '')
  return { n: 0, partial: norm.length < '</tool_call>'.length && '</tool_call>'.startsWith(norm) }
}

function findToolCallCloseEnd(block: string): number {
  const openMatch = TOOL_CALL_OPEN_RE.exec(block)
  const bodyStart = openMatch ? openMatch[0].length : 0
  let i = bodyStart
  while (i < block.length && isSpace(block[i]!)) { i += 1 }
  if (i >= block.length) { return -1 }
  if (block[i] === '`') {
    const tail = block.slice(i)
    const fm = FENCED_JSON_OPEN_RE.exec(tail)
    if (fm) {
      i += fm[0].length
      while (i < block.length && isSpace(block[i]!)) { i += 1 }
      if (i >= block.length) { return -1 }
    } else if (!tail.includes('\n') && tail.length < 32) {
      return -1
    }
  }
  const first = block[i]!
  if (first === '{' || first === '[') {
    let inStr = false
    let escaped = false
    for (; i < block.length; i += 1) {
      const c = block[i]!
      if (inStr) {
        if (escaped) { escaped = false }
        else if (c === '\\') { escaped = true }
        else if (c === '"') { inStr = false }
        continue
      }
      if (c === '"') {
        inStr = true
      } else if (c === '<' || c === '\uFF1C') {
        const m = TOOL_CALL_CLOSE_RE.exec(block.slice(i))
        if (m && m.index === 0) { return i + m[0].length }
      }
    }
    return -1
  }
  if (first === '<' || first === '\uFF1C') {
    for (; i < block.length; i += 1) {
      const c = block[i]!
      if (c !== '<' && c !== '\uFF1C') { continue }
      const tail = block.slice(i)
      if (QWEN_PARAM_OPEN_RE.test(tail)) {
        const pm = QWEN_PARAM_CLOSE_RE.exec(tail)
        if (!pm) { return -1 }
        i += pm.index + pm[0].length - 1
        continue
      }
      const cm = TOOL_CALL_CLOSE_RE.exec(tail)
      if (cm && cm.index === 0) { return i + cm[0].length }
    }
    return -1
  }
  const m = TOOL_CALL_CLOSE_RE.exec(block.slice(bodyStart))
  return m ? bodyStart + m.index + m[0].length : -1
}

export function findLeakedBlockCloseEnd(kind: LeakedBlockKind, block: string): number {
  if (kind === 'dsml') {
    const m = DSML_CALLS_CLOSE_RE.exec(block)
    return m ? m.index + m[0].length : -1
  }
  if (kind === 'dsml-invoke') {
    const m = DSML_INVOKE_CLOSE_RE.exec(block)
    return m ? m.index + m[0].length : -1
  }
  if (kind === 'ds-calls') {
    const m = DS_CALLS_END_RE.exec(block)
    return m ? m.index + m[0].length : -1
  }
  if (kind === 'ds-call') {
    const m = DS_CALL_END_RE.exec(block)
    return m ? m.index + m[0].length : -1
  }
  return findToolCallCloseEnd(block)
}
