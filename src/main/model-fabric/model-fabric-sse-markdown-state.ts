// Streaming CommonMark fenced code block (``` / ~~~) and inline backtick span tracker (W1-02).

export type MarkdownCodeState = {
  atLineStart: boolean
  lineIndent: number
  fence: { char: '`' | '~'; len: number } | null
  inlineTicks: number
  inlineSawNewline: boolean
}

export type MarkdownProseScanResult<TKind extends string> =
  | { action: 'emit_all' }
  | { action: 'hold'; emitEnd: number }
  | { action: 'opener'; start: number; kind: TKind }

export function createMarkdownCodeState(): MarkdownCodeState {
  return {
    atLineStart: true,
    lineIndent: 0,
    fence: null,
    inlineTicks: 0,
    inlineSawNewline: false
  }
}

const MAX_FENCE_INFO_HOLD_CHARS = 256

function countRun(text: string, start: number, target: string): number {
  let i = start
  while (i < text.length && text[i] === target) {
    i += 1
  }
  return i - start
}

/**
 * Advances `md` across `buf`, returning the first leaked tool opener strictly outside Markdown
 * fenced code blocks (` ``` ` / ` ~~~ `) and inline code spans (`` `...` ``).
 * Holds partial fence/backtick/opener boundaries in `buf.slice(emitEnd)` when `final === false`.
 */
export function scanProseOutsideMarkdownCode<TKind extends string>(
  buf: string,
  md: MarkdownCodeState,
  final: boolean,
  matchOpenerAt: (text: string, at: number) => { kind?: TKind; full: boolean; partial: boolean }
): MarkdownProseScanResult<TKind> {
  let i = 0
  while (i < buf.length) {
    const ch = buf[i]!

    if (md.fence !== null) {
      if (md.atLineStart) {
        if (ch === ' ' && md.lineIndent < 3) {
          md.lineIndent += 1
          i += 1
          continue
        }
        if (ch === md.fence.char) {
          const runLen = countRun(buf, i, ch)
          const j = i + runLen
          if (j === buf.length && !final) {
            return { action: 'hold', emitEnd: i }
          }
          if (runLen >= md.fence.len) {
            let k = j
            while (k < buf.length && (buf[k] === ' ' || buf[k] === '\t' || buf[k] === '\r')) {
              k += 1
            }
            if (k === buf.length && !final) {
              return { action: 'hold', emitEnd: i }
            }
            if (k === buf.length || buf[k] === '\n') {
              md.fence = null
              md.atLineStart = k < buf.length
              md.lineIndent = 0
              i = k < buf.length ? k + 1 : k
              continue
            }
          }
          md.atLineStart = false
          md.lineIndent = 0
          i = j
          continue
        }
        if (ch === '\n') {
          md.atLineStart = true
          md.lineIndent = 0
          i += 1
          continue
        }
        if (ch === '\r') {
          i += 1
          continue
        }
        md.atLineStart = false
        md.lineIndent = 0
        i += 1
        continue
      }
      const nl = buf.indexOf('\n', i)
      if (nl === -1) {
        return { action: 'emit_all' }
      }
      md.atLineStart = true
      md.lineIndent = 0
      i = nl + 1
      continue
    }

    if (md.inlineTicks > 0) {
      if (ch === '`') {
        const runLen = countRun(buf, i, '`')
        const j = i + runLen
        if (j === buf.length && !final) {
          return { action: 'hold', emitEnd: i }
        }
        if (runLen === md.inlineTicks) {
          md.inlineTicks = 0
        }
        md.inlineSawNewline = false
        md.atLineStart = false
        md.lineIndent = 0
        i = j
        continue
      }
      if (ch === '\n') {
        if (md.inlineSawNewline) {
          md.inlineTicks = 0
          md.inlineSawNewline = false
        } else {
          md.inlineSawNewline = true
        }
        md.atLineStart = true
        md.lineIndent = 0
        i += 1
        continue
      }
      if (ch === ' ' || ch === '\t' || ch === '\r') {
        if (ch === ' ' && md.atLineStart && md.lineIndent < 3) {
          md.lineIndent += 1
        }
        i += 1
        continue
      }
      md.inlineSawNewline = false
      md.atLineStart = false
      md.lineIndent = 0
      i += 1
      continue
    }

    if (ch === '`') {
      const runLen = countRun(buf, i, '`')
      const j = i + runLen
      if (j === buf.length && !final) {
        return { action: 'hold', emitEnd: i }
      }
      if (md.atLineStart && runLen >= 3) {
        const nl = buf.indexOf('\n', j)
        const lineEnd = nl === -1 ? buf.length : nl
        const tickInInfo = buf.indexOf('`', j)
        if (tickInInfo !== -1 && tickInInfo < lineEnd) {
          md.inlineTicks = runLen
          md.inlineSawNewline = false
          md.atLineStart = false
          md.lineIndent = 0
          i = j
          continue
        }
        if (nl === -1 && !final && buf.length - i < MAX_FENCE_INFO_HOLD_CHARS) {
          return { action: 'hold', emitEnd: i }
        }
        md.fence = { char: '`', len: runLen }
        md.atLineStart = nl !== -1
        md.lineIndent = 0
        i = nl !== -1 ? nl + 1 : buf.length
        continue
      }
      md.inlineTicks = runLen
      md.inlineSawNewline = false
      md.atLineStart = false
      md.lineIndent = 0
      i = j
      continue
    }

    if (ch === '~' && md.atLineStart) {
      const runLen = countRun(buf, i, '~')
      const j = i + runLen
      if (j === buf.length && !final) {
        return { action: 'hold', emitEnd: i }
      }
      if (runLen >= 3) {
        const nl = buf.indexOf('\n', j)
        if (nl === -1 && !final && buf.length - i < MAX_FENCE_INFO_HOLD_CHARS) {
          return { action: 'hold', emitEnd: i }
        }
        md.fence = { char: '~', len: runLen }
        md.atLineStart = nl !== -1
        md.lineIndent = 0
        i = nl !== -1 ? nl + 1 : buf.length
        continue
      }
      md.atLineStart = false
      md.lineIndent = 0
      i = j
      continue
    }

    if (ch === '<' || ch === '\uFF1C') {
      const matched = matchOpenerAt(buf, i)
      if (matched.full && matched.kind) {
        return { action: 'opener', start: i, kind: matched.kind }
      }
      if (matched.partial && !final) {
        return { action: 'hold', emitEnd: i }
      }
      md.atLineStart = false
      md.lineIndent = 0
      i += 1
      continue
    }

    if (ch === '\n') {
      md.atLineStart = true
      md.lineIndent = 0
      i += 1
      continue
    }
    if (ch === '\r') {
      i += 1
      continue
    }
    if (ch === ' ' && md.atLineStart && md.lineIndent < 3) {
      md.lineIndent += 1
      i += 1
      continue
    }
    md.atLineStart = false
    md.lineIndent = 0
    i += 1
  }
  return { action: 'emit_all' }
}
