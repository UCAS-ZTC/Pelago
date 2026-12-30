// Strict indentation-aware Python subset lexer (ASCII-only identifiers, no triple quotes, no coding cookies).

export type PyTokKind = 'num' | 'str' | 'bytes' | 'fstr' | 'ident' | 'op' | 'nl' | 'indent' | 'dedent' | 'eof'
export type PyTok = { kind: PyTokKind; value: string }

const CODING_COOKIE_RE = /coding[=:\s]/i
const MULTI_OPS = [
  '//=', '**=', '<<', '>>', '//', '**', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '&=', '|='
]

const CONTROL_ESCAPES: Readonly<Record<string, string>> = { a: '\x07', b: '\b', f: '\f', v: '\v' }

/** Null where Python would read a character this reader does not: a path must never look like another one. */
export function decodePyString(raw: string, isRaw: boolean): string | null {
  if (isRaw) {
    return raw
  }
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i]!
    if (c !== '\\') {
      out += c
      continue
    }
    const n = raw[++i]
    if (n === undefined) { return null }
    if (n === 'n') { out += '\n' }
    else if (n === 'r') { out += '\r' }
    else if (n === 't') { out += '\t' }
    else if (n === '\\') { out += '\\' }
    else if (n === "'") { out += "'" }
    else if (n === '"') { out += '"' }
    else if (n === '0' && !/^[0-7]/.test(raw.slice(i + 1))) { out += '\0' }
    else if (/[0-7NU\n\r]/.test(n)) { return null }
    else if (CONTROL_ESCAPES[n]) { out += CONTROL_ESCAPES[n] }
    else if (n === 'x' && /^[0-9a-fA-F]{2}$/.test(raw.slice(i + 1, i + 3))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(i + 1, i + 3), 16))
      i += 2
    } else if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 1, i + 5))) {
      out += String.fromCharCode(Number.parseInt(raw.slice(i + 1, i + 5), 16))
      i += 4
    } else {
      out += `\\${n}`
    }
  }
  return out
}

export function tokenizePython(src: string): PyTok[] | null {
  // Reject non-standard line separators and NUL/control chars.
  if (/(?![\t\r\n])\p{Cc}|[\u0085\u2028\u2029]/u.test(src)) {
    return null
  }
  const tokens: PyTok[] = []
  const indents = [0]
  let bracketDepth = 0
  let atLineStart = true
  let lineNo = 1

  for (let i = 0; i < src.length; ) {
    if (atLineStart && bracketDepth === 0) {
      let col = 0
      while (i < src.length && (src[i] === ' ' || src[i] === '\t')) {
        col += src[i] === '\t' ? 4 : 1
        i += 1
      }
      if (i >= src.length) { break }
      if (src[i] === '\r' || src[i] === '\n') {
        i += src[i] === '\r' && src[i + 1] === '\n' ? 2 : 1
        lineNo += 1
        continue
      }
      if (src[i] === '#') {
        const nl = src.indexOf('\n', i)
        const comment = nl === -1 ? src.slice(i) : src.slice(i, nl)
        if (lineNo <= 2 && CODING_COOKIE_RE.test(comment)) { return null }
        if (nl === -1) { break }
        i = nl + 1
        lineNo += 1
        continue
      }
      atLineStart = false
      const cur = indents.at(-1)!
      if (col > cur) {
        indents.push(col)
        tokens.push({ kind: 'indent', value: '' })
      } else if (col < cur) {
        while (indents.length > 1 && indents.at(-1)! > col) {
          indents.pop()
          tokens.push({ kind: 'dedent', value: '' })
        }
        if (indents.at(-1)! !== col) { return null }
      }
    }
    const ch = src[i]!
    if (ch === ' ' || ch === '\t') { i += 1; continue }
    if (ch === '\\') { return null }
    if (ch === '\r' || ch === '\n') {
      i += ch === '\r' && src[i + 1] === '\n' ? 2 : 1
      lineNo += 1
      if (bracketDepth === 0) {
        if (tokens.length > 0 && tokens.at(-1)!.kind !== 'nl') {
          tokens.push({ kind: 'nl', value: '\n' })
        }
        atLineStart = true
      }
      continue
    }
    if (ch === '#') {
      const nl = src.indexOf('\n', i)
      const comment = nl === -1 ? src.slice(i) : src.slice(i, nl)
      if (CODING_COOKIE_RE.test(comment)) { return null }
      i = nl === -1 ? src.length : nl
      continue
    }
    const strPrefix = /^([rRfFbB]{0,2})(['"])/.exec(src.slice(i))
    if (strPrefix) {
      const prefix = strPrefix[1]!.toLowerCase()
      const quote = strPrefix[2]!
      if (prefix !== '' && !/^(?:r|f|b|fr|rf|rb|br)$/.test(prefix)) { return null }
      const qStart = i + prefix.length
      if (src.slice(qStart, qStart + 3) === quote.repeat(3)) { return null }
      let j = qStart + 1
      while (j < src.length && src[j] !== quote) {
        if (src[j] === '\r' || src[j] === '\n') { return null }
        j += src[j] === '\\' ? 2 : 1
      }
      if (j >= src.length) { return null }
      const rawBody = src.slice(qStart + 1, j)
      i = j + 1
      if (prefix.includes('f')) {
        tokens.push({ kind: 'fstr', value: `${prefix.includes('r') ? 'r' : ''}\0${rawBody}` })
      } else {
        const decoded = decodePyString(rawBody, prefix.includes('r'))
        if (decoded === null) { return null }
        tokens.push({ kind: prefix.includes('b') ? 'bytes' : 'str', value: decoded })
      }
      continue
    }
    const numM = /^(?:\d+(?:\.\d*)?|\.\d+)(?![A-Za-z0-9_])/.exec(src.slice(i))
    if (numM) {
      if (numM[0].replace('.', '').length > 12) { return null }
      tokens.push({ kind: 'num', value: numM[0] })
      i += numM[0].length
      continue
    }
    const idM = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))
    if (idM) {
      tokens.push({ kind: 'ident', value: idM[0] })
      i += idM[0].length
      continue
    }
    const two = MULTI_OPS.find((op) => src.startsWith(op, i))
    if (two) {
      if (two === '<<' || two === '>>') { return null }
      tokens.push({ kind: 'op', value: two })
      i += two.length
      continue
    }
    if ('()[]{},:;.+-*/%<>=&|'.includes(ch)) {
      if ('([{'.includes(ch)) { bracketDepth += 1 }
      else if (')]}'.includes(ch) && (bracketDepth -= 1) < 0) { return null }
      tokens.push({ kind: 'op', value: ch })
      i += 1
      continue
    }
    return null
  }
  if (bracketDepth !== 0) { return null }
  if (tokens.length > 0 && tokens.at(-1)!.kind !== 'nl') {
    tokens.push({ kind: 'nl', value: '\n' })
  }
  while (indents.length > 1) {
    indents.pop()
    tokens.push({ kind: 'dedent', value: '' })
  }
  tokens.push({ kind: 'eof', value: '' })
  return tokens
}
