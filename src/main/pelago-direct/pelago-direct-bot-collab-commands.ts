// Strict single-command validators for host-governed Pelago collaboration CLI commands:
// dashboard cards, grounded artifacts, shared/department memory, subordinate staged writes,
// workflow plan/run controls (for non-Direct engines), and host-scoped orchestration queries.
import { checkPelagoCommandFilePaths } from './pelago-cli-command-check'
import {
  BOT_THREE_WORD_COLLAB_SPECS,
  BOT_TWO_WORD_COLLAB_SPECS,
  ORCHESTRATION_COLLAB_SPECS,
  type CollabSpecEntry
} from './pelago-direct-bot-collab-command-specs'
import { parseGovernedTokens, validateGovernedFlags } from './pelago-direct-command-tokenizer'
import type { DirectReadScope } from './pelago-direct-plain-read'
import type { GovernedParsedToken } from './pelago-direct-worker-command'

const CARD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/
const TOPIC_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
const WORKFLOW_OR_RUN_ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,99}$/u
const EMPLOYEE_NAME_MAX_CHARS = 64

function isOwnCli(token: GovernedParsedToken | undefined): boolean {
  return token !== undefined && !token.wasQuoted && /^(?:pelago|orca|orca-dev)$/.test(token.text)
}

function isValidPositional(
  kind: NonNullable<CollabSpecEntry['positional']>,
  token: GovernedParsedToken
): boolean {
  if (!token.wasQuoted && (token.text.startsWith('@') || token.text === '--%')) {
    return false
  }
  switch (kind) {
    case 'card-id':
      return CARD_ID_RE.test(token.text)
    case 'topic-name':
      return TOPIC_NAME_RE.test(token.text) && !token.text.includes('..')
    case 'workflow-id':
      return WORKFLOW_OR_RUN_ID_RE.test(token.text)
    case 'employee':
      return (
        token.text.length > 0 &&
        token.text.length <= EMPLOYEE_NAME_MAX_CHARS &&
        !token.text.includes('..')
      )
  }
}

function resolveCollabSpec(
  tokens: readonly GovernedParsedToken[],
  includeOtherEngineOnly: boolean
): { entry: CollabSpecEntry; flagStartIdx: number } | null {
  const group = tokens[1]
  const sub = tokens[2]
  if (!isOwnCli(tokens[0]) || !group || !sub || group.wasQuoted || sub.wasQuoted) {
    return null
  }
  if (group.text === 'orchestration') {
    const entry = ORCHESTRATION_COLLAB_SPECS.get(sub.text)
    return entry ? { entry, flagStartIdx: 3 } : null
  }
  if (group.text !== 'bot') {
    return null
  }
  const twoWord = BOT_TWO_WORD_COLLAB_SPECS.get(sub.text)
  if (twoWord) {
    return !twoWord.otherEngineOnly || includeOtherEngineOnly
      ? { entry: twoWord, flagStartIdx: 3 }
      : null
  }
  const action = tokens[3]
  if (!action || action.wasQuoted) {
    return null
  }
  const threeWord = BOT_THREE_WORD_COLLAB_SPECS.get(`${sub.text} ${action.text}`)
  if (!threeWord || (threeWord.otherEngineOnly && !includeOtherEngineOnly)) {
    return null
  }
  return { entry: threeWord, flagStartIdx: 4 }
}

/** Matches a newly allowed host-governed Pelago CLI command and checks all file flags against `scope`. */
export function matchGovernedCollabCommand(
  command: string,
  scope: DirectReadScope,
  options: { includeOtherEngineOnly?: boolean } = {}
): { opens: string[]; strictModeAllowed: true } | null {
  if (scope.actsForOwner !== true) {
    return null
  }
  const tokens = parseGovernedTokens(command)
  if (!tokens) {
    return null
  }
  const resolved = resolveCollabSpec(tokens, options.includeOtherEngineOnly === true)
  if (!resolved) {
    return null
  }
  const { entry, flagStartIdx } = resolved
  let startIdx = flagStartIdx
  const maybePositional = tokens[startIdx]
  if (entry.positional && maybePositional && !maybePositional.text.startsWith('-')) {
    if (!isValidPositional(entry.positional, maybePositional)) {
      return null
    }
    startIdx += 1
  }
  if (!validateGovernedFlags(tokens, startIdx, entry.flags, true)) {
    return null
  }
  const argWords = tokens.slice(startIdx).map((tok) => tok.text)
  const checked = checkPelagoCommandFilePaths(entry.key, argWords, scope, tokens, startIdx)
  if (!checked) {
    return null
  }
  return { opens: checked.opens, strictModeAllowed: true }
}

/**
 * True when an already-validated governed command is the CLI counterpart of a native Pelago Direct tool
 * that passes in Mode C (`approval`) because the host enforces Mode C rules itself.
 */
export function isStrictModeNativeEquivalentCommand(command: string): boolean {
  const tokens = parseGovernedTokens(command)
  if (!tokens || !isOwnCli(tokens[0])) {
    return false
  }
  const group = tokens[1]
  const sub = tokens[2]
  if (!group || !sub || group.wasQuoted || sub.wasQuoted) {
    return false
  }
  if (group.text === 'orchestration') {
    return (
      sub.text === 'send' ||
      sub.text === 'reply' ||
      sub.text === 'worker-show' ||
      sub.text === 'worker-list' ||
      sub.text === 'worker-read' ||
      sub.text === 'task-list' ||
      sub.text === 'inbox' ||
      sub.text === 'check'
    )
  }
  if (group.text !== 'bot') {
    return false
  }
  if (sub.text === 'report' || sub.text === 'escalate' || sub.text === 'dispatch') {
    return true
  }
  const action = tokens[3]
  if (!action || action.wasQuoted) {
    return false
  }
  if (sub.text === 'delegation') {
    return (
      action.text === 'accept' ||
      action.text === 'reject' ||
      action.text === 'cancel' ||
      action.text === 'list' ||
      action.text === 'show' ||
      action.text === 'ask' ||
      action.text === 'answer' ||
      action.text === 'progress'
    )
  }
  if (sub.text === 'model') {
    return action.text === 'runs' || action.text === 'stop'
  }
  return sub.text === 'pipeline' && action.text === 'run'
}
