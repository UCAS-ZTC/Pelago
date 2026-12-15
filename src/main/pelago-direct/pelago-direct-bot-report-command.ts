// Strict printable-ASCII single-command validator for delegated `orca|pelago bot report|escalate` calls.

const MAX_BOT_REPORT_COMMAND_CHARS = 4_096
// Strict printable ASCII only: eliminates Unicode line separators (\u0085, \u2028, \u2029),
// NBSP (\u00A0), curly smart quotes (\u2018-\u201D), control chars, and shell confusables.
const PRINTABLE_ASCII_ONLY_RE = /^[\x20-\x7e]+$/
// Reject any POSIX or PowerShell command separator, substitution, or redirect character.
const FORBIDDEN_BOT_REPORT_CHARS_RE = /[;|&$`><()]/
const FORBIDDEN_UNQUOTED_BOT_REPORT_CHARS_RE = /[{}[\]~*?#\\!^%]/

const BOT_REPORT_VALUE_FLAGS = new Set([
  '--delegation',
  '--id',
  '--task',
  '--summary',
  '--result-json',
  '--artifacts'
])
const BOT_ESCALATE_VALUE_FLAGS = new Set([
  '--delegation',
  '--id',
  '--task',
  '--reason',
  '--severity'
])
const BOT_REPORT_BOOL_FLAGS = new Set(['--json'])

/**
 * Strict parser for single-command `orca|pelago bot report|escalate ...` invocations.
 * Rejects ANY shell metacharacters so delegated bot sessions can report back without deadlocking on UI approval.
 */
export function isSafeSingleBotReportCommand(rawCommand: string): boolean {
  const trimmed = rawCommand.trim()
  if (!trimmed || trimmed.length > MAX_BOT_REPORT_COMMAND_CHARS) {
    return false
  }
  if (!PRINTABLE_ASCII_ONLY_RE.test(trimmed) || FORBIDDEN_BOT_REPORT_CHARS_RE.test(trimmed)) {
    return false
  }
  const tokens: { text: string; wasQuoted: boolean; firstQuoteOffset: number }[] = []
  let current = ''
  let inToken = false
  let tokenQuoted = false
  let firstQuoteOffset = -1
  let quote: "'" | '"' | null = null
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!
    if (quote !== null) {
      // Prevent POSIX double-quote escape desync (`\"`).
      if (quote === '"' && ch === '\\' && trimmed[i + 1] === '"') {
        return false
      }
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      inToken = true
      if (!tokenQuoted) {
        tokenQuoted = true
        firstQuoteOffset = current.length
      }
      continue
    }
    if (ch === ' ') {
      if (inToken) {
        tokens.push({ text: current, wasQuoted: tokenQuoted, firstQuoteOffset })
        current = ''
        inToken = false
        tokenQuoted = false
        firstQuoteOffset = -1
      }
      continue
    }
    if (FORBIDDEN_UNQUOTED_BOT_REPORT_CHARS_RE.test(ch)) {
      return false
    }
    current += ch
    inToken = true
  }
  if (quote !== null) {
    return false
  }
  if (inToken) {
    tokens.push({ text: current, wasQuoted: tokenQuoted, firstQuoteOffset })
  }
  if (tokens.length < 3) {
    return false
  }
  const [bin, group, sub] = tokens
  if (!bin || !group || !sub || bin.wasQuoted || group.wasQuoted || sub.wasQuoted) {
    return false
  }
  if ((bin.text !== 'orca' && bin.text !== 'pelago') || group.text !== 'bot') {
    return false
  }
  if (sub.text !== 'report' && sub.text !== 'escalate') {
    return false
  }
  const valueFlags = sub.text === 'report' ? BOT_REPORT_VALUE_FLAGS : BOT_ESCALATE_VALUE_FLAGS
  for (let i = 3; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    // Block PowerShell splatting (`@args`) and stop-parsing (`--%`).
    if (!tok.wasQuoted && (tok.text.startsWith('@') || tok.text === '--%')) {
      return false
    }
    if (!tok.wasQuoted && BOT_REPORT_BOOL_FLAGS.has(tok.text)) {
      continue
    }
    if (!tok.wasQuoted && valueFlags.has(tok.text)) {
      const valueTok = tokens[i + 1]
      if (
        !valueTok ||
        (!valueTok.wasQuoted && (valueTok.text.startsWith('@') || valueTok.text === '--%'))
      ) {
        return false
      }
      i += 1
      continue
    }
    const eqIdx = tok.text.indexOf('=')
    if (
      eqIdx > 0 &&
      (!tok.wasQuoted || tok.firstQuoteOffset > eqIdx) &&
      valueFlags.has(tok.text.slice(0, eqIdx))
    ) {
      continue
    }
    return false
  }
  return true
}
