// Pure syntax parsers for single-quoted whole-file shell writes:
// 1. PowerShell single-quoted here-string piped to Set-Content (`@'\n...\n'@ | Set-Content ...`)
// 2. POSIX single-quoted heredoc redirected from cat (`cat > file <<'EOF'\n...\nEOF`)
// Single-quoted delimiters never perform shell expansion; any unsafe flag, variable, pipe, or glob returns null.

export type ParsedShellFileWrite = {
  /** Shell syntax matched for this single-quoted write. */
  style: 'powershell' | 'posix'
  /** Target path as written in the shell command (unquoted). */
  path: string
  /** Optional commands following the file write, to be judged separately under normal shell rules. */
  restCommand?: string
}

const SAFE_ENCODING_RE = /^[A-Za-z0-9_-]{1,32}$/
const SAFE_DELIM_RE = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/
const UNSAFE_PATH_CHAR_RE = /[\p{Cc}$\x60*?[\],|&;<>()]/u

type LiteralWord = { value: string; end: number }

/** Reads one literal shell path token (unquoted or single/double quoted) without variables or globs. */
function readLiteralPathToken(
  text: string,
  start: number,
  options: { allowDoubleQuoteBackslash?: boolean } = {}
): LiteralWord | null {
  let i = start
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) {
    i += 1
  }
  if (i >= text.length) {
    return null
  }
  const ch = text[i]!
  if (ch === "'" || ch === '"') {
    const end = text.indexOf(ch, i + 1)
    if (end === -1) {
      return null
    }
    const raw = text.slice(i + 1, end)
    // Reject variables/escapes inside double quotes (PowerShell does not treat `\` as an escape).
    const dqDisallowed = options.allowDoubleQuoteBackslash ? /[$\x60]/ : /[$\x60\\]/
    if (ch === '"' && dqDisallowed.test(raw)) {
      return null
    }
    if (!raw || UNSAFE_PATH_CHAR_RE.test(raw)) {
      return null
    }
    return { value: raw, end: end + 1 }
  }
  let end = i
  while (end < text.length && !/[\s;|&<>()"'`]/.test(text[end]!)) {
    end += 1
  }
  const raw = text.slice(i, end)
  if (!raw || raw.startsWith('-') || UNSAFE_PATH_CHAR_RE.test(raw)) {
    return null
  }
  return { value: raw, end }
}

/** Splits a single statement line at the first unquoted `;`, `&&`, or newline; rejects `|`, `||`, `&`, redirects. */
function splitStatementAndRest(text: string): { head: string; restCommand?: string } | null {
  let quote: "'" | '"' | null = null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (quote) {
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (ch === '\r' || ch === '\n' || ch === ';') {
      const rest = text.slice(i + 1).trim()
      return { head: text.slice(0, i).trim(), ...(rest ? { restCommand: rest } : {}) }
    }
    if (ch === '&' && text[i + 1] === '&') {
      const rest = text.slice(i + 2).trim()
      return { head: text.slice(0, i).trim(), ...(rest ? { restCommand: rest } : {}) }
    }
    if (ch === '|' || ch === '&' || ch === '>' || ch === '<' || ch === '$' || ch === '`' || ch === '(' || ch === ')') {
      return null
    }
  }
  return quote !== null ? null : { head: text.trim() }
}

function parseSetContentTarget(head: string): string | null {
  const match = /^set-content(?=[ \t])/i.exec(head)
  if (!match) {
    return null
  }
  let i = match[0].length
  let targetPath: string | null = null
  let sawEncoding = false
  while (i < head.length) {
    while (i < head.length && (head[i] === ' ' || head[i] === '\t')) {
      i += 1
    }
    if (i >= head.length) {
      break
    }
    if (head[i] === '-') {
      let end = i + 1
      while (end < head.length && /[A-Za-z0-9_-]/.test(head[end]!)) {
        end += 1
      }
      const flag = head.slice(i, end).toLowerCase()
      if (end < head.length && head[end] !== ' ' && head[end] !== '\t') {
        return null
      }
      i = end
      if (flag === '-literalpath' || flag === '-path') {
        if (targetPath !== null) {
          return null
        }
        const tok = readLiteralPathToken(head, i, { allowDoubleQuoteBackslash: true })
        if (!tok) {
          return null
        }
        targetPath = tok.value
        i = tok.end
      } else if (flag === '-encoding') {
        const tok = sawEncoding ? null : readLiteralPathToken(head, i)
        if (!tok || !SAFE_ENCODING_RE.test(tok.value)) {
          return null
        }
        sawEncoding = true
        i = tok.end
      } else if (flag !== '-nonewline' && flag !== '-force') {
        return null
      }
      continue
    }
    if (targetPath !== null) {
      return null
    }
    const tok = readLiteralPathToken(head, i, { allowDoubleQuoteBackslash: true })
    if (!tok) {
      return null
    }
    targetPath = tok.value
    i = tok.end
  }
  return targetPath
}

function parsePowerShellHereStringWrite(raw: string): ParsedShellFileWrite | null {
  const open = /^[ \t]*@'[ \t]*\r?\n/.exec(raw)
  if (!open) {
    return null
  }
  // PowerShell ends a single-quoted here-string strictly at the first column-0 `'@`.
  const bodyStart = open[0].length
  let closeEnd = -1
  if (raw.startsWith("'@", bodyStart)) {
    closeEnd = bodyStart + 2
  } else {
    const match = /\r?\n'@/.exec(raw.slice(bodyStart))
    if (!match) {
      return null
    }
    closeEnd = bodyStart + match.index + match[0].length
  }
  const afterClose = raw.slice(closeEnd)
  const pipeMatch = /^[ \t]*\|[ \t]*/.exec(afterClose)
  if (!pipeMatch) {
    return null
  }
  const split = splitStatementAndRest(afterClose.slice(pipeMatch[0].length))
  const target = split ? parseSetContentTarget(split.head) : null
  return target
    ? { style: 'powershell', path: target, ...(split?.restCommand ? { restCommand: split.restCommand } : {}) }
    : null
}

function parsePosixHeredocHeader(
  headerLine: string
): { path: string; delimiter: string; inlineRest?: string } | null {
  const trimmed = headerLine.trim()
  if (!/^cat(?=[ \t<>])/i.test(trimmed)) {
    return null
  }
  let i = 3
  let targetPath: string | null = null
  let delimiter: string | null = null
  let inlineRest: string | undefined
  while (i < trimmed.length) {
    while (i < trimmed.length && (trimmed[i] === ' ' || trimmed[i] === '\t')) {
      i += 1
    }
    if (i >= trimmed.length) {
      break
    }
    if (trimmed[i] === ';') {
      inlineRest = trimmed.slice(i + 1).trim() || undefined
      break
    }
    if (trimmed[i] === '&' && trimmed[i + 1] === '&') {
      inlineRest = trimmed.slice(i + 2).trim() || undefined
      break
    }
    if (trimmed[i] === '>') {
      if (trimmed[i + 1] === '>' || targetPath !== null) {
        return null
      }
      const tok = readLiteralPathToken(trimmed, i + 1)
      if (!tok) {
        return null
      }
      targetPath = tok.value
      i = tok.end
      continue
    }
    if (trimmed[i] === '<' && trimmed[i + 1] === '<') {
      if (delimiter !== null) {
        return null
      }
      let j = i + 2
      while (j < trimmed.length && (trimmed[j] === ' ' || trimmed[j] === '\t')) {
        j += 1
      }
      const endQuote = trimmed[j] === "'" ? trimmed.indexOf("'", j + 1) : -1
      const delim = endQuote === -1 ? '' : trimmed.slice(j + 1, endQuote)
      if (!SAFE_DELIM_RE.test(delim)) {
        return null
      }
      delimiter = delim
      i = endQuote + 1
      continue
    }
    return null
  }
  return targetPath && delimiter
    ? { path: targetPath, delimiter, ...(inlineRest ? { inlineRest } : {}) }
    : null
}

function parsePosixHeredocWrite(raw: string): ParsedShellFileWrite | null {
  const nl = raw.indexOf('\n')
  if (nl === -1) {
    return null
  }
  const parsed = parsePosixHeredocHeader(raw.slice(0, nl).replace(/\r$/, ''))
  if (!parsed) {
    return null
  }
  const lines = raw.slice(nl + 1).split('\n')
  const closeLineIdx = lines.findIndex((line) => line.replace(/\r$/, '') === parsed.delimiter)
  if (closeLineIdx === -1) {
    return null
  }
  const afterLines = lines.slice(closeLineIdx + 1).join('\n').trim()
  const restParts = [parsed.inlineRest, afterLines].filter((part): part is string => Boolean(part))
  const restCommand = restParts.length > 0 ? restParts.join('\n') : undefined
  return { style: 'posix', path: parsed.path, ...(restCommand ? { restCommand } : {}) }
}

/** Parses either a PowerShell `@'...'@ | Set-Content` or POSIX `cat > file <<'DELIM' ... DELIM` write. */
export function parseSingleQuotedShellFileWrite(command: string): ParsedShellFileWrite | null {
  const trimmed = command.trimStart()
  if (trimmed.startsWith("@'")) {
    return parsePowerShellHereStringWrite(trimmed)
  }
  if (/^cat(?=[ \t<>])/i.test(trimmed)) {
    return parsePosixHeredocWrite(trimmed)
  }
  return null
}
