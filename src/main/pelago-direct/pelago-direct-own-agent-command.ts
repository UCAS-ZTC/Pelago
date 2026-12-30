// Pure syntax validators for standalone read-only `pelago|orca agent list|show|read` CLI invocations.
import { ORCA_SESSION_ADDRESS_PREFIX } from '../../shared/agent-session/identity/orca-session-address-prefix'
import { isTerminalHandle } from '../../shared/terminal/terminal-handle-prefix'
import { parseGovernedTokens } from './pelago-direct-command-tokenizer'

const POSITIVE_INT_RE = /^[1-9]\d{0,5}$/
const SAFE_SESSION_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const AGENT_LIST_STATE_RE = /^(?:working|blocked|waiting|done)$/i
const AGENT_LIST_WORKTREE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/
const CHAT_TAB_PREFIXES = ['structured-agent-session-', 'agent-session:']

function normalizeAgentReadId(raw: string): string | null {
  let id = raw.trim()
  if (!id) {
    return null
  }
  for (const prefix of CHAT_TAB_PREFIXES) {
    if (id.startsWith(prefix)) {
      id = id.slice(prefix.length)
      break
    }
  }
  if (id.startsWith(ORCA_SESSION_ADDRESS_PREFIX)) {
    id = id.slice(ORCA_SESSION_ADDRESS_PREFIX.length)
  }
  id = id.replace(
    /_([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/i,
    '_$1_$2_$3_$4_$5'
  )
  if (!id || isTerminalHandle(id) || !SAFE_SESSION_ID_RE.test(id)) {
    return null
  }
  return id
}

/** Parses a standalone, single-command `pelago|orca agent read|show <id> [--limit <n>] [--json]` and returns
 *  the normalized target session ID; returns null if any pipe, redirect, chain, wrapper, or extra flag is present. */
export function parseOwnAgentReadTarget(raw: string): string | null {
  const tokens = parseGovernedTokens(raw)
  if (!tokens || tokens.length < 4) {
    return null
  }
  const [bin, group, sub] = tokens
  if (!bin || !group || !sub || bin.wasQuoted || group.wasQuoted || sub.wasQuoted) {
    return null
  }
  if (bin.text !== 'pelago' && bin.text !== 'orca' && bin.text !== 'orca-dev') {
    return null
  }
  if (group.text !== 'agent' || (sub.text !== 'read' && sub.text !== 'show')) {
    return null
  }
  const allowLimit = sub.text === 'read'
  let targetRaw: string | null = null
  for (let i = 3; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (!tok.wasQuoted && (tok.text.startsWith('@') || tok.text === '--%')) {
      return null
    }
    if (!tok.wasQuoted && tok.text === '--json') {
      continue
    }
    if (allowLimit && !tok.wasQuoted && tok.text === '--limit') {
      const next = tokens[i + 1]
      if (!next || !POSITIVE_INT_RE.test(next.text)) {
        return null
      }
      i += 1
      continue
    }
    if (
      allowLimit &&
      tok.text.startsWith('--limit=') &&
      (!tok.wasQuoted || tok.firstQuoteOffset > '--limit'.length)
    ) {
      if (!POSITIVE_INT_RE.test(tok.text.slice('--limit='.length))) {
        return null
      }
      continue
    }
    if (!tok.wasQuoted && tok.text === '--id') {
      const next = tokens[i + 1]
      if (
        targetRaw !== null ||
        !next ||
        !next.text ||
        next.text.startsWith('--') ||
        (!next.wasQuoted && next.text.startsWith('@'))
      ) {
        return null
      }
      targetRaw = next.text
      i += 1
      continue
    }
    if (tok.text.startsWith('--id=') && (!tok.wasQuoted || tok.firstQuoteOffset > '--id'.length)) {
      const val = tok.text.slice('--id='.length)
      if (targetRaw !== null || !val) {
        return null
      }
      targetRaw = val
      continue
    }
    if (tok.text.startsWith('-') || targetRaw !== null) {
      return null
    }
    targetRaw = tok.text
  }
  return targetRaw !== null ? normalizeAgentReadId(targetRaw) : null
}

/** True for a standalone `pelago|orca agent list [--worktree <sel>] [--state <st>] [--json]` without remote flags. */
export function isOwnAgentListCommand(raw: string): boolean {
  const tokens = parseGovernedTokens(raw)
  if (!tokens || tokens.length < 3) {
    return false
  }
  const [bin, group, sub] = tokens
  if (
    !bin ||
    !group ||
    !sub ||
    bin.wasQuoted ||
    group.wasQuoted ||
    sub.wasQuoted ||
    (bin.text !== 'pelago' && bin.text !== 'orca' && bin.text !== 'orca-dev') ||
    group.text !== 'agent' ||
    sub.text !== 'list'
  ) {
    return false
  }
  for (let i = 3; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (!tok.wasQuoted && (tok.text.startsWith('@') || tok.text === '--%')) {
      return false
    }
    if (!tok.wasQuoted && tok.text === '--json') {
      continue
    }
    if (!tok.wasQuoted && tok.text === '--state') {
      const next = tokens[i + 1]
      if (!next || !AGENT_LIST_STATE_RE.test(next.text)) {
        return false
      }
      i += 1
      continue
    }
    if (tok.text.startsWith('--state=') && (!tok.wasQuoted || tok.firstQuoteOffset > '--state'.length)) {
      if (!AGENT_LIST_STATE_RE.test(tok.text.slice('--state='.length))) {
        return false
      }
      continue
    }
    if (!tok.wasQuoted && tok.text === '--worktree') {
      const next = tokens[i + 1]
      if (!next || !AGENT_LIST_WORKTREE_RE.test(next.text) || next.text.includes('..')) {
        return false
      }
      i += 1
      continue
    }
    if (
      tok.text.startsWith('--worktree=') &&
      (!tok.wasQuoted || tok.firstQuoteOffset > '--worktree'.length)
    ) {
      const val = tok.text.slice('--worktree='.length)
      if (!AGENT_LIST_WORKTREE_RE.test(val) || val.includes('..')) {
        return false
      }
      continue
    }
    return false
  }
  return true
}
