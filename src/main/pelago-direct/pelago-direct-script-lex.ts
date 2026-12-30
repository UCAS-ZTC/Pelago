// Comment/string lexers and static string-concatenation folders for Python and JS/TS script inspection.

export type LexedPythonSource = {
  code: string
  strings: string[]
  foldedStrings: string[]
}

/** Lexes Python source into comment-free code (preserving single-line safe literals) plus raw & folded string literals. */
export function lexPythonSource(source: string): LexedPythonSource {
  const strings: string[] = []
  let code = ''
  let i = 0
  while (i < source.length) {
    const ch = source[i]!
    if (ch === '#') {
      while (i < source.length && source[i] !== '\n') { i += 1 }
      continue
    }
    const triple = source.slice(i, i + 3)
    if (triple === '"""' || triple === "'''") {
      const end = source.indexOf(triple, i + 3)
      strings.push(end === -1 ? source.slice(i + 3) : source.slice(i + 3, end))
      code += ' "" '
      i = end === -1 ? source.length : end + 3
      continue
    }
    if (ch === '"' || ch === "'") {
      let body = ''
      i += 1
      while (i < source.length && source[i] !== ch) {
        if (source[i] === '\\' && i + 1 < source.length) {
          body += source[i + 1]!
          i += 2
        } else if (source[i] === '\n') {
          break
        } else {
          body += source[i]!
          i += 1
        }
      }
      if (source[i] === ch) { i += 1 }
      strings.push(body)
      const safeLit = body.length <= 120 ? body.replace(/["\\\r\n]/g, '') : ''
      code += ` "${safeLit}" `
      continue
    }
    code += ch
    i += 1
  }
  const foldedStrings: string[] = []
  // Fold `"o" + "s"` or implicit adjacent `"o" "s"` string concatenations into joined literals.
  const concatRe = /"([^"]*)"(?:\s*(?:\+\s*)?"([^"]*)")+/g
  let m: RegExpExecArray | null
  while ((m = concatRe.exec(code)) !== null) {
    const joined = [...m[0].matchAll(/"([^"]*)"/g)].map((p) => p[1]!).join('')
    if (joined) { foldedStrings.push(joined) }
  }
  return { code, strings, foldedStrings }
}

/** Lexes JS/TS source into comment-free code (preserving single-line specifiers) and extracted string literals. */
export function lexJsSource(source: string): { code: string; strings: string[] } {
  const strings: string[] = []
  let code = ''
  let i = 0
  while (i < source.length) {
    const ch = source[i]!
    const next = source[i + 1] ?? ''
    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') { i += 1 }
      continue
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      i = end === -1 ? source.length : end + 2
      code += ' '
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      let body = ''
      i += 1
      while (i < source.length && source[i] !== ch) {
        if (source[i] === '\\' && i + 1 < source.length) {
          body += source[i + 1]!
          i += 2
        } else if (ch !== '`' && source[i] === '\n') {
          break
        } else {
          body += source[i]!
          i += 1
        }
      }
      if (source[i] === ch) { i += 1 }
      strings.push(body)
      code += ` "${body.replace(/["\\\r\n]/g, '')}" `
      continue
    }
    code += ch
    i += 1
  }
  return { code, strings }
}

/** Statically folds simple JS module-specifier concatenations (e.g. `"child_" + "process"`, `["child","process"].join("_")`). */
export function foldJsModuleExpr(expr: string): string | null {
  const trimmed = expr.trim()
  if (/^"[^"]*"(?:\s*\+\s*"[^"]*")+$/.test(trimmed)) {
    return [...trimmed.matchAll(/"([^"]*)"/g)].map((m) => m[1]!).join('')
  }
  const joinMatch = /^\[\s*((?:"[^"]*"\s*,\s*)*"[^"]*"\s*)\]\s*\.\s*join\s*\(\s*"([^"]*)"\s*\)$/.exec(trimmed)
  if (joinMatch) {
    return [...joinMatch[1]!.matchAll(/"([^"]*)"/g)].map((m) => m[1]!).join(joinMatch[2]!)
  }
  const concatMatch = /^"([^"]*)"\s*\.\s*concat\s*\(([^)]+)\)$/.exec(trimmed)
  if (concatMatch) {
    const parts = [...concatMatch[2]!.matchAll(/"([^"]*)"/g)].map((m) => m[1]!)
    if (parts.length > 0) { return concatMatch[1]! + parts.join('') }
  }
  // Template literal whose interpolated parts are all static literals (`child_${"process"}`).
  if (/^"[^"]*\$\{[^}]+\}[^"]*"$/.test(trimmed)) {
    const inner = trimmed.slice(1, -1)
    const stripped = inner.replace(/\$\{\s*"([^"]*)"\s*\}/g, '$1')
    if (!stripped.includes('${')) { return stripped }
  }
  return null
}

/** Finds every call matching `headRe` (ending at `(`) and returns its balanced inner argument text plus optional binding prefix. */
export function extractBalancedJsCalls(
  code: string,
  headRe: RegExp
): { binding: string; arg: string }[] {
  const out: { binding: string; arg: string }[] = []
  let m: RegExpExecArray | null
  while ((m = headRe.exec(code)) !== null) {
    let depth = 1
    let i = m.index + m[0].length
    const start = i
    while (i < code.length && depth > 0) {
      const ch = code[i]!
      if (ch === '"') {
        i += 1
        while (i < code.length && code[i] !== '"') { i += 1 }
      } else if (ch === '(') {
        depth += 1
      } else if (ch === ')') {
        depth -= 1
        if (depth === 0) { break }
      }
      i += 1
    }
    if (depth === 0) {
      out.push({ binding: m[1] ?? '', arg: code.slice(start, i) })
    }
  }
  return out
}
