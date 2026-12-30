// Strict positive allowlist for read-only PowerShell `Get-Command` / `gcm` lookups.
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'

const TRAILING_STDERR_DISCARD_RE = /[ \t]+2>\s?(?:&1|\/dev\/null|\$null|nul)$/i
const GET_CMD_ERROR_ACTIONS = new Set(['silentlycontinue', 'ignore', 'stop', 'continue'])
const GET_CMD_TYPES = new Set([
  'application',
  'cmdlet',
  'function',
  'alias',
  'filter',
  'script',
  'externalscript',
  'all'
])
const SAFE_CMD_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const SMALL_COUNT_RE = /^[1-9]\d{0,2}$/

/** True when `command` is a single read-only `Get-Command` / `gcm` lookup of plain command name(s). */
export function isSafeReadOnlyGetCommand(command: string, actsForOwner: boolean): boolean {
  if (!actsForOwner) {
    return false
  }
  const trimmed = command.trim().replace(TRAILING_STDERR_DISCARD_RE, '').trim()
  if (!trimmed) {
    return false
  }
  const tokens = tokenizeStrictSingleCommand(trimmed)
  if (!tokens || tokens.length < 2 || tokens[0]!.wasQuoted) {
    return false
  }
  const prog = tokens[0]!.text.toLowerCase().replace(/\.exe$/, '')
  if (prog !== 'get-command' && prog !== 'gcm') {
    return false
  }
  let nameCount = 0
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    const low = tok.text.toLowerCase()
    if (!tok.wasQuoted && tok.text.startsWith('-')) {
      if (low === '-all') {
        continue
      }
      if (low === '-name') {
        const next = tokens[i + 1]
        if (!next || !SAFE_CMD_NAME_RE.test(next.text)) {
          return false
        }
        nameCount += 1
        i += 1
        continue
      }
      if (low === '-erroraction' || low === '-ea') {
        const next = tokens[i + 1]
        if (!next || next.wasQuoted || !GET_CMD_ERROR_ACTIONS.has(next.text.toLowerCase())) {
          return false
        }
        i += 1
        continue
      }
      if (low === '-commandtype') {
        const next = tokens[i + 1]
        if (!next || next.wasQuoted || !GET_CMD_TYPES.has(next.text.toLowerCase())) {
          return false
        }
        i += 1
        continue
      }
      if (low === '-totalcount') {
        const next = tokens[i + 1]
        if (!next || next.wasQuoted || !SMALL_COUNT_RE.test(next.text)) {
          return false
        }
        i += 1
        continue
      }
      return false
    }
    for (const piece of tok.text.replace(/,$/, '').split(',')) {
      if (!SAFE_CMD_NAME_RE.test(piece)) {
        return false
      }
      nameCount += 1
    }
  }
  return nameCount > 0
}
