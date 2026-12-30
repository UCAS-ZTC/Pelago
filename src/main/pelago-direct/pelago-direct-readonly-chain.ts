// Quote-aware, cross-shell-safe splitter for chained read-only commands (`;`, `&&`, `||`, newlines) and trailing pipes.
import { isPlainFilter } from '../employee-actions/employee-shell-filters'

// Control chars (except \t, \r, \n), smart quotes/dashes, backticks, and invisible format controls.
const FORBIDDEN_CHAIN_CHARS_RE =
  /(?:(?![\t\r\n])\p{Cc}|[\u00A0\u200B-\u200F\u2013-\u201F\u2028\u2029\u202A-\u202E\u2032\u2033\u2060-\u206F\uFEFF`])/u

/** Splits a shell command into sequential parts at unquoted `;`, `&&`, `||`, or line breaks.
 *  Returns null on unclosed quotes, quote-escape desync (`\"` / `\'`), expansion openers, or malformed operators. */
export function splitReadOnlyChain(
  command: string,
  options?: { allowSingleAmpersand?: boolean }
): string[] | null {
  if (!command || command.length > 8_192 || FORBIDDEN_CHAIN_CHARS_RE.test(command)) {
    return null
  }
  if (command.includes('$(') || command.includes('${')) {
    return null
  }
  const parts: string[] = []
  let start = 0
  let quote: "'" | '"' | null = null
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i]!
    const next = command[i + 1] ?? ''
    if (quote !== null) {
      if (ch === quote) {
        quote = null
        continue
      }
      // Reject backslash before quote/backslash so Bash and PowerShell can never disagree on quote boundaries.
      if (ch === '\\' && (next === quote || next === '\\')) {
        return null
      }
      if (quote === "'" && ch === '"') {
        return null
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '\r' || ch === '\n') {
      parts.push(command.slice(start, i).trim())
      if (ch === '\r' && next === '\n') {
        i += 1
      }
      start = i + 1
      continue
    }
    if (ch === ';') {
      if (next === ';') {
        return null
      }
      parts.push(command.slice(start, i).trim())
      start = i + 1
      continue
    }
    if (ch === '&') {
      // Allow `2>&1` stderr merge (validated strictly per part afterwards).
      if (i >= 2 && command[i - 1] === '>' && command[i - 2] === '2' && next === '1') {
        continue
      }
      if (next === '&') {
        if (command[i + 2] === '&') {
          return null
        }
        parts.push(command.slice(start, i).trim())
        i += 1
        start = i + 1
        continue
      }
      if (options?.allowSingleAmpersand && next !== '>') {
        parts.push(command.slice(start, i).trim())
        start = i + 1
        continue
      }
      return null
    }
    if (ch === '|' && next === '|') {
      if (command[i + 2] === '|') {
        return null
      }
      parts.push(command.slice(start, i).trim())
      i += 1
      start = i + 1
      continue
    }
    if (ch === '|' && next === '&') {
      return null
    }
  }
  if (quote !== null) {
    return null
  }
  parts.push(command.slice(start).trim())
  // Allow at most a single trailing separator (e.g. `cmd;`), never leading or empty middle segments.
  while (parts.length > 1 && parts.at(-1) === '') {
    parts.pop()
  }
  return parts.length > 0 && parts.every((part) => part.length > 0) ? parts : null
}

/** Splits a single chain segment into base view + trailing plain output filters at unquoted `|`.
 *  Strips harmless trailing stderr redirects outside quotes; returns null if any filter is unsafe. */
export function splitTrailingPlainFilters(
  segment: string,
  options?: { allowWindowsNul?: boolean }
): { view: string; filters: string[]; hadPipe: boolean } | null {
  const redirectRe = options?.allowWindowsNul
    ? /[ \t]+2>\s?(?:&1|\/dev\/null|\$null|nul)$/i
    : /[ \t]+2>\s?(?:&1|\/dev\/null|\$null)$/i
  const pipeParts: string[] = []
  let start = 0
  let quote: "'" | '"' | null = null
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!
    if (quote !== null) {
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '|') {
      if (segment[i + 1] === '|') {
        return null
      }
      pipeParts.push(segment.slice(start, i).trim())
      start = i + 1
    }
  }
  if (quote !== null) {
    return null
  }
  pipeParts.push(segment.slice(start).trim())
  if (pipeParts.some((p) => p.length === 0)) {
    return null
  }
  const view = pipeParts[0]!.replace(redirectRe, '').trim()
  const filters = pipeParts.slice(1).map((f) => f.replace(redirectRe, '').trim())
  if (!view || !filters.every((f) => isPlainFilter(f))) {
    return null
  }
  return { view, filters, hadPipe: filters.length > 0 }
}
