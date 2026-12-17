// Strict UTF-8 single-command validator for governed `orca|pelago bot (report|escalate|dispatch|delegation)` calls.
import { ORCA_CLI_SHELL_LAUNCHER } from '../../shared/cli/orca-cli-display-command'

const MAX_BOT_COMMAND_CHARS = 8_192

// Reject ALL control chars (C0/DEL/C1 including \n, \r, \t, \u0085), Unicode line/paragraph
// separators (\u2028, \u2029), NBSP (\u00A0), curly smart quotes (\u2018-\u201F, \u2032-\u2033),
// and bidi/invisible format controls (\u200B-\u200F, \u202A-\u202E, \u2060-\u206F, \uFEFF).
const FORBIDDEN_UNIVERSAL_CHARS_RE =
  /[\p{Cc}\u00a0\u200b-\u200f\u2018-\u201f\u2028\u2029\u202a-\u202e\u2032\u2033\u2060-\u206f\ufeff`]/u

// Unquoted characters forbidden in POSIX or PowerShell (separators, redirects, expansions, globs,
// subshells, PowerShell splatting/type literals, non-ASCII whitespace, and PowerShell dash confusables).
const FORBIDDEN_UNQUOTED_CHARS_RE =
  /[;|&$`><(){}[\]~*?#\\!^%\u1680\u2000-\u200a\u2013-\u2015\u202f\u205f\u3000]/

// Windows cmd.exe metacharacters dangerous even inside quotes during `.cmd` `%*` reparsing
// (single quotes are not delimiters in cmd.exe; `%VAR%`/`!VAR!` expand inside double quotes too).
const FORBIDDEN_QUOTED_CMD_METACHARS_RE = /[&|<>%^!]/

type FlagSpec = {
  valueFlags: ReadonlySet<string>
  boolFlags: ReadonlySet<string>
}

const REPORT_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--delegation',
    '--id',
    '--task',
    '--summary',
    '--result-json',
    '--artifacts'
  ]),
  boolFlags: new Set(['--json'])
}

const ESCALATE_SPEC: FlagSpec = {
  valueFlags: new Set(['--delegation', '--id', '--task', '--reason', '--severity']),
  boolFlags: new Set(['--json'])
}

const DISPATCH_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--to',
    '--title',
    '--body',
    '--prompt',
    '--criteria',
    '--batch',
    '--expected-count',
    '--parent',
    '--notify',
    '--grant',
    '--tier',
    '--specialty',
    '--timeout-minutes',
    '--max-revisions'
  ]),
  boolFlags: new Set(['--json'])
}

const DELEGATION_LIST_SPEC: FlagSpec = {
  valueFlags: new Set(['--bot', '--batch']),
  boolFlags: new Set(['--active', '--json'])
}

const DELEGATION_SHOW_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--delegation']),
  boolFlags: new Set(['--json'])
}

const DELEGATION_MUTATE_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--delegation', '--feedback']),
  boolFlags: new Set(['--json'])
}

const DELEGATION_SUB_SPECS: Readonly<Record<string, FlagSpec>> = {
  list: DELEGATION_LIST_SPEC,
  show: DELEGATION_SHOW_SPEC,
  accept: DELEGATION_MUTATE_SPEC,
  reject: DELEGATION_MUTATE_SPEC,
  cancel: DELEGATION_MUTATE_SPEC
}

type ParsedToken = {
  text: string
  wasQuoted: boolean
  firstQuoteOffset: number
}

function tokenizeStrictSingleCommand(raw: string): ParsedToken[] | null {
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
  let quote: "'" | '"' | null = null

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (quote !== null) {
      if (ch === quote) {
        quote = null
        continue
      }
      if (FORBIDDEN_QUOTED_CMD_METACHARS_RE.test(ch)) {
        return null
      }
      if (quote === "'") {
        // cmd.exe ignores single quotes, so an embedded `"` flips cmd.exe's quoting state.
        if (ch === '"') {
          return null
        }
      } else {
        // Inside double quotes, `$` triggers expansion in both POSIX sh and PowerShell.
        if (ch === '$') {
          return null
        }
        // Prevent POSIX vs PowerShell backslash-quote escape desync (`\"` or `\\`).
        if (ch === '\\' && (raw[i + 1] === '"' || raw[i + 1] === '\\')) {
          return null
        }
      }
      current += ch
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
    if (FORBIDDEN_UNQUOTED_CHARS_RE.test(ch)) {
      return null
    }
    current += ch
    inToken = true
  }
  if (quote !== null) {
    return null
  }
  if (inToken) {
    tokens.push({ text: current, wasQuoted: tokenQuoted, firstQuoteOffset })
  }
  return tokens
}

function parseGovernedTokens(rawCommand: string): ParsedToken[] | null {
  const trimmed = rawCommand.trim()
  if (!trimmed || trimmed.length > MAX_BOT_COMMAND_CHARS) {
    return null
  }
  if (process.platform !== 'win32' && trimmed.startsWith(`${ORCA_CLI_SHELL_LAUNCHER} `)) {
    const rest = trimmed.slice(ORCA_CLI_SHELL_LAUNCHER.length + 1).trimStart()
    const restTokens = tokenizeStrictSingleCommand(rest)
    if (!restTokens) {
      return null
    }
    return [{ text: 'orca', wasQuoted: false, firstQuoteOffset: -1 }, ...restTokens]
  }
  return tokenizeStrictSingleCommand(trimmed)
}

function validateFlags(
  tokens: readonly ParsedToken[],
  startIdx: number,
  spec: FlagSpec
): boolean {
  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    // Block PowerShell splatting (`@args`) and stop-parsing (`--%`).
    if (!tok.wasQuoted && (tok.text.startsWith('@') || tok.text === '--%')) {
      return false
    }
    if (!tok.wasQuoted && spec.boolFlags.has(tok.text)) {
      continue
    }
    if (!tok.wasQuoted && spec.valueFlags.has(tok.text)) {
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
      spec.valueFlags.has(tok.text.slice(0, eqIdx))
    ) {
      continue
    }
    return false
  }
  return true
}

function matchGovernedCommand(
  rawCommand: string,
  allowDelegationOps: boolean
): boolean {
  const tokens = parseGovernedTokens(rawCommand)
  if (!tokens || tokens.length < 3) {
    return false
  }
  const [bin, group, sub] = tokens
  if (!bin || !group || !sub || bin.wasQuoted || group.wasQuoted || sub.wasQuoted) {
    return false
  }
  if ((bin.text !== 'orca' && bin.text !== 'pelago') || group.text !== 'bot') {
    return false
  }
  if (sub.text === 'report') {
    return validateFlags(tokens, 3, REPORT_SPEC)
  }
  if (sub.text === 'escalate') {
    return validateFlags(tokens, 3, ESCALATE_SPEC)
  }
  if (!allowDelegationOps) {
    return false
  }
  if (sub.text === 'dispatch') {
    return validateFlags(tokens, 3, DISPATCH_SPEC)
  }
  if (sub.text === 'delegation') {
    const action = tokens[3]
    if (!action || action.wasQuoted) {
      return false
    }
    const spec = DELEGATION_SUB_SPECS[action.text]
    if (!spec) {
      return false
    }
    return validateFlags(tokens, 4, spec)
  }
  return false
}

/**
 * Strict UTF-8 single-command parser for `orca|pelago bot report|escalate ...` invocations.
 * Supports CJK and normal punctuation inside quotes while rejecting all shell metacharacters,
 * command substitutions, control/bidi characters, and non-allowlisted flags.
 */
export function isSafeSingleBotReportCommand(rawCommand: string): boolean {
  return matchGovernedCommand(rawCommand, false)
}

/**
 * Strict UTF-8 single-command parser for all server-governed Pelago delegation CLI operations:
 * `orca|pelago bot report`, `bot escalate`, `bot dispatch`, and `bot delegation (list|show|accept|reject|cancel)`.
 */
export function isSafeSingleGovernedBotCommand(rawCommand: string): boolean {
  return matchGovernedCommand(rawCommand, true)
}

