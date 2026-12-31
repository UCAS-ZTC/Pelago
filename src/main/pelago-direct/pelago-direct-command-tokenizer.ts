// Strict UTF-8 single-command tokenizer & flag validator shared by Pelago Direct command guards.
import { ORCA_CLI_SHELL_LAUNCHER } from '../../shared/cli/orca-cli-display-command'
import {
  isSafeSingleQuotedJsonPayload,
  isSafeUnderPowerShellRawQuotes,
  withReadableDrivePaths
} from './pelago-direct-command-quotes'
import type {
  GovernedFlagSpec as FlagSpec,
  GovernedParsedToken as ParsedToken
} from './pelago-direct-worker-command'

export const MAX_BOT_COMMAND_CHARS = 8_192

// Reject ALL control chars (C0/DEL/C1 including \n, \r, \t, \u0085), Unicode line/paragraph
// separators (\u2028, \u2029), NBSP (\u00A0), curly smart quotes (\u2018-\u201F, \u2032-\u2033),
// and bidi/invisible format controls (\u200B-\u200F, \u202A-\u202E, \u2060-\u206F, \uFEFF).
const FORBIDDEN_UNIVERSAL_CHARS_RE =
  /[\p{Cc}\u00a0\u200b-\u200f\u2018-\u201f\u2028\u2029\u202a-\u202e\u2032\u2033\u2060-\u206f\ufeff`]/u

// Unquoted characters forbidden in POSIX or PowerShell (separators, redirects, expansions, globs,
// subshells, PowerShell splatting/type literals, non-ASCII whitespace, and PowerShell dash confusables).
const FORBIDDEN_UNQUOTED_CHARS_RE =
  /[;|&$`><(){}[\]~*?#\\!^%\u1680\u2000-\u200a\u2013-\u2015\u202f\u205f\u3000]/

// Windows cmd.exe metacharacters dangerous even inside quotes during `.cmd` `%*` reparsing.
const FORBIDDEN_QUOTED_CMD_METACHARS_RE = /[&|<>^!]/
const CMD_PERCENT_FOLLOW_RE = /[A-Za-z0-9_~*:%]/
const GIT_FORMAT_QUOTE_PREFIX_RE = /^--(?:format=|pretty=t?format:|date=format(?:-local)?:)$/
const CMD_ENV_PAIR_RE = /%[A-Za-z0-9_]+%/

export function tokenizeStrictSingleCommand(
  raw: string,
  options?: {
    allowDoubleQuoteEscapes?: boolean
    allowGitFormatQuotes?: boolean
    allowSingleQuotedJson?: boolean
    allowQuotedCommaLists?: boolean
  }
): ParsedToken[] | null {
  if (!raw || raw.length > MAX_BOT_COMMAND_CHARS || FORBIDDEN_UNIVERSAL_CHARS_RE.test(raw)) {
    return null
  }
  // Defense in depth: forbid command/parameter substitution openers everywhere (even inside single quotes).
  if (raw.includes('$(') || raw.includes('${')) {
    return null
  }
  const tokens: ParsedToken[] = []
  let current = ''
  let inToken = false
  let tokenQuoted = false
  let firstQuoteOffset = -1
  let closedQuoteInToken = false
  let quote: "'" | '"' | null = null
  let singleQuoteStartOffset = -1
  let singleQuoteNeedsJsonCheck = false
  let sawEscapedQuote = false
  let expectAfterComma = false
  const allowDqEscapes = options?.allowDoubleQuoteEscapes === true
  const allowGitFormat = options?.allowGitFormatQuotes === true
  const allowSingleQuotedJson = options?.allowSingleQuotedJson === true
  const allowQuotedCommaLists = options?.allowQuotedCommaLists === true
  const isGitFormatToken = (): boolean =>
    allowGitFormat &&
    (GIT_FORMAT_QUOTE_PREFIX_RE.test(current) ||
      current.startsWith('--format=') ||
      current.startsWith('--pretty=format:') ||
      current.startsWith('--pretty=tformat:') ||
      current.startsWith('--date=format') ||
      tokens.at(-1)?.text === '--format' ||
      tokens.at(-1)?.text === '--pretty')

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (quote !== null) {
      if (ch === quote) {
        if (quote === "'" && singleQuoteNeedsJsonCheck) {
          if (!isSafeSingleQuotedJsonPayload(current.slice(singleQuoteStartOffset))) {
            return null
          }
          singleQuoteNeedsJsonCheck = false
        }
        singleQuoteStartOffset = -1
        quote = null
        closedQuoteInToken = true
        continue
      }
      if (FORBIDDEN_QUOTED_CMD_METACHARS_RE.test(ch)) {
        return null
      }
      if (ch === '%') {
        if (isGitFormatToken()) {
          if (CMD_ENV_PAIR_RE.test(raw.slice(i))) {
            return null
          }
        } else {
          const prev = i > 0 ? raw[i - 1]! : ''
          const next = i + 1 < raw.length ? raw[i + 1]! : ''
          if (!/[0-9]/.test(prev) || (next !== '' && next !== quote && CMD_PERCENT_FOLLOW_RE.test(next))) {
            return null
          }
        }
      }
      if (quote === "'") {
        // cmd.exe ignores single quotes (`"` flips quoting state), and Windows PowerShell 5.1
        // wraps single-quoted arguments with spaces in `"..."` without escaping a trailing `\`
        // (`'a \'` -> `"a \"`), letting CommandLineToArgvW merge adjacent arguments and smuggle flags.
        // For governed Pelago CLI commands only, allow strictly balanced single-quoted JSON payloads.
        if (ch === '"') {
          if (!allowSingleQuotedJson) {
            return null
          }
          singleQuoteNeedsJsonCheck = true
        } else if (ch === '\\' && raw[i + 1] === "'") {
          return null
        } else if (ch === '\\' && raw[i + 1] === '\\') {
          if (!allowSingleQuotedJson || raw[i + 2] === '"' || raw[i + 2] === "'") {
            return null
          }
          singleQuoteNeedsJsonCheck = true
        }
      } else {
        // Inside double quotes, `$` triggers expansion in both POSIX sh and PowerShell.
        if (ch === '$') {
          return null
        }
        if (ch === '\\' && (raw[i + 1] === '"' || raw[i + 1] === '\\')) {
          if (!allowDqEscapes) {
            return null
          }
          if (raw[i + 1] === '"') {
            sawEscapedQuote = true
          }
          current += raw[i + 1]!
          i += 1
          continue
        }
      }
      current += ch
      continue
    }
    if (ch === ' ') {
      if (inToken) {
        tokens.push({ text: current, wasQuoted: tokenQuoted, firstQuoteOffset })
        current = ''
        inToken = false
        tokenQuoted = false
        firstQuoteOffset = -1
        closedQuoteInToken = false
        expectAfterComma = false
      }
      continue
    }
    if (allowQuotedCommaLists && ch === ',') {
      if (expectAfterComma) {
        return null
      }
      if (inToken) {
        if (tokenQuoted) {
          tokens.push({ text: current, wasQuoted: true, firstQuoteOffset })
          current = ''
          inToken = false
          tokenQuoted = false
          firstQuoteOffset = -1
          closedQuoteInToken = false
          expectAfterComma = true
          continue
        }
        // Leave unquoted commas (e.g. `Get-ChildItem -LiteralPath memory,plans`) inside the raw token
        // so callers that explicitly allow unquoted comma lists handle them while strict callers reject `,`.
      } else {
        const prev = tokens.at(-1)
        if (!prev || tokens.length < 2 || !prev.wasQuoted) {
          return null
        }
        expectAfterComma = true
        continue
      }
    }
    if (closedQuoteInToken) {
      return null
    }
    if (ch === "'" || ch === '"') {
      if (
        current.length > 0 &&
        !current.endsWith('=') &&
        !(allowGitFormat && GIT_FORMAT_QUOTE_PREFIX_RE.test(current))
      ) {
        return null
      }
      quote = ch
      if (ch === "'") {
        singleQuoteStartOffset = current.length
        singleQuoteNeedsJsonCheck = false
      }
      inToken = true
      expectAfterComma = false
      if (!tokenQuoted) {
        tokenQuoted = true
        firstQuoteOffset = current.length
      }
      continue
    }
    if (FORBIDDEN_UNQUOTED_CHARS_RE.test(ch)) {
      return null
    }
    if (expectAfterComma) {
      return null
    }
    current += ch
    inToken = true
    expectAfterComma = false
  }
  if (quote !== null || expectAfterComma) {
    return null
  }
  if (sawEscapedQuote && !isSafeUnderPowerShellRawQuotes(raw)) {
    return null
  }
  if (inToken) {
    tokens.push({ text: current, wasQuoted: tokenQuoted, firstQuoteOffset })
  }
  return tokens
}

export function parseGovernedTokens(rawCommand: string): ParsedToken[] | null {
  const trimmed = withReadableDrivePaths(rawCommand.trim())
  if (!trimmed || trimmed.length > MAX_BOT_COMMAND_CHARS) {
    return null
  }
  const opts = { allowDoubleQuoteEscapes: true, allowSingleQuotedJson: true }
  if (process.platform !== 'win32' && trimmed.startsWith(`${ORCA_CLI_SHELL_LAUNCHER} `)) {
    const rest = trimmed.slice(ORCA_CLI_SHELL_LAUNCHER.length + 1).trimStart()
    const restTokens = tokenizeStrictSingleCommand(rest, opts)
    if (!restTokens) {
      return null
    }
    return [{ text: 'orca', wasQuoted: false, firstQuoteOffset: -1 }, ...restTokens]
  }
  return tokenizeStrictSingleCommand(trimmed, opts)
}

export function validateGovernedFlags(
  tokens: readonly ParsedToken[],
  startIdx: number,
  spec: FlagSpec,
  allowHelp = false
): boolean {
  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (!tok.wasQuoted && (tok.text.startsWith('@') || tok.text === '--%')) {
      return false
    }
    if (!tok.wasQuoted && (spec.boolFlags.has(tok.text) || (allowHelp && tok.text === '--help'))) {
      continue
    }
    if (!tok.wasQuoted && spec.valueFlags.has(tok.text)) {
      const valueTok = tokens[i + 1]
      if (
        !valueTok ||
        valueTok.text.length === 0 ||
        (!valueTok.wasQuoted && (valueTok.text.startsWith('@') || valueTok.text === '--%')) ||
        valueTok.text.startsWith('--')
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
      spec.valueFlags.has(tok.text.slice(0, eqIdx))
    ) {
      continue
    }
    return false
  }
  return true
}
