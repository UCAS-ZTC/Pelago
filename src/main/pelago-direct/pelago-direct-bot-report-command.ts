// Strict UTF-8 single-command validator for governed `orca|pelago bot (report|escalate|dispatch|delegation|artifact)` calls.
import { PELAGO_ARTIFACT_ID_PATTERN } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  parseGovernedTokens,
  tokenizeStrictSingleCommand,
  validateGovernedFlags as validateFlags
} from './pelago-direct-command-tokenizer'
import {
  matchGovernedEventRuleCommand,
  matchGovernedOwnAutomationCommand
} from './pelago-direct-bot-automation-command'
import { matchGovernedBotModelOrConfigureCommand } from './pelago-direct-bot-model-command'
import { matchGovernedToolCommand } from './pelago-direct-engine-commands'
import { isSafeLocalGitCommitCommand } from './pelago-direct-git-commit-command'
import {
  matchGovernedWorkspaceOrOrchestrationCommand,
  matchIsolatedWorkerCheckTokens,
  type GovernedFlagSpec as FlagSpec,
  type GovernedParsedToken
} from './pelago-direct-worker-command'

const REPORT_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--delegation',
    '--id',
    '--task',
    '--summary',
    '--result-json',
    '--artifacts',
    '--deliverables',
    '--deliverable'
  ]),
  boolFlags: new Set(['--json'])
}

const ARTIFACT_SHOW_SPEC: FlagSpec = {
  valueFlags: new Set(['--artifact-id']),
  boolFlags: new Set(['--json', '--freshness', '--no-snapshot'])
}

const ARTIFACT_LIST_SPEC: FlagSpec = {
  valueFlags: new Set(['--bot', '--task', '--context', '--worktree', '--verdict', '--limit']),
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
    '--timeout',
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

const DELEGATION_ACCEPT_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--delegation', '--batch', '--feedback']),
  boolFlags: new Set(['--json'])
}

const DELEGATION_MUTATE_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--delegation', '--feedback']),
  boolFlags: new Set(['--json'])
}

const BOT_ITEM_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

const BOT_LIST_SPEC: FlagSpec = {
  valueFlags: new Set([]),
  boolFlags: new Set(['--json'])
}

const BOT_ITEM_LIST_SPEC: FlagSpec = {
  valueFlags: new Set(['--bot', '--status', '--chat', '--link', '--limit', '--cursor']),
  boolFlags: new Set(['--all', '--here', '--json'])
}

const BOT_ITEM_SHOW_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--after']),
  boolFlags: new Set(['--json'])
}

// Explicitly exclude file-reading/attaching flags (`--file`, `--*-file`) from auto-allow in `ask` mode.
const BOT_ITEM_ADD_SPEC: FlagSpec = {
  valueFlags: new Set(['--title', '--description', '--done-means', '--status', '--link', '--for', '--chat']),
  boolFlags: new Set(['--json'])
}

const BOT_ITEM_SET_SPEC: FlagSpec = {
  valueFlags: new Set([
    '--id',
    '--expected-version',
    '--title',
    '--description',
    '--done-means',
    '--status',
    '--note',
    '--reason',
    '--comment',
    // A question for the owner; asking it must not need an approval of its own.
    '--ask',
    '--option',
    '--recommended'
  ]),
  boolFlags: new Set(['--json', '--multi'])
}

const BOT_ITEM_COMMENT_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--text']),
  boolFlags: new Set(['--json'])
}

const BOT_ITEM_DONE_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--note']),
  boolFlags: new Set(['--json'])
}

const BOT_ITEM_CANCEL_SPEC: FlagSpec = {
  valueFlags: new Set(['--id', '--reason']),
  boolFlags: new Set(['--json'])
}

const BOT_ITEM_SUB_SPECS: Readonly<
  Record<string, { spec: FlagSpec; allowPositionalId?: boolean }>
> = {
  list: { spec: BOT_ITEM_LIST_SPEC },
  show: { spec: BOT_ITEM_SHOW_SPEC, allowPositionalId: true },
  add: { spec: BOT_ITEM_ADD_SPEC },
  set: { spec: BOT_ITEM_SET_SPEC, allowPositionalId: true },
  comment: { spec: BOT_ITEM_COMMENT_SPEC, allowPositionalId: true },
  done: { spec: BOT_ITEM_DONE_SPEC, allowPositionalId: true },
  cancel: { spec: BOT_ITEM_CANCEL_SPEC, allowPositionalId: true }
}

const DELEGATION_SUB_SPECS: Readonly<Record<string, FlagSpec>> = {
  list: DELEGATION_LIST_SPEC,
  show: DELEGATION_SHOW_SPEC,
  accept: DELEGATION_ACCEPT_SPEC,
  reject: DELEGATION_MUTATE_SPEC,
  cancel: DELEGATION_MUTATE_SPEC
}

function matchGovernedCommand(
  rawCommand: string,
  allowDelegationOps: boolean
): boolean {
  const tokens = parseGovernedTokens(rawCommand)
  return tokens !== null && matchGovernedTokens(tokens, allowDelegationOps)
}

export function matchGovernedTokens(
  tokens: readonly GovernedParsedToken[],
  allowDelegationOps: boolean
): boolean {
  const [bin, group, sub] = tokens
  if (!bin || !group || !sub || bin.wasQuoted || group.wasQuoted || sub.wasQuoted) {
    return false
  }
  if (bin.text !== 'orca' && bin.text !== 'pelago' && bin.text !== 'orca-dev') {
    return false
  }
  if (allowDelegationOps && group.text === 'automations') {
    return matchGovernedOwnAutomationCommand(tokens, validateFlags)
  }
  if (allowDelegationOps && group.text === 'event') {
    return matchGovernedEventRuleCommand(tokens, validateFlags)
  }
  if (allowDelegationOps && group.text !== 'bot') {
    return matchGovernedWorkspaceOrOrchestrationCommand(tokens, 'bot', validateFlags)
  }
  if (group.text !== 'bot') {
    return false
  }
  if (sub.text === 'report') {
    return validateFlags(tokens, 3, REPORT_SPEC, allowDelegationOps)
  }
  if (sub.text === 'escalate') {
    return validateFlags(tokens, 3, ESCALATE_SPEC, allowDelegationOps)
  }
  if (!allowDelegationOps) {
    return false
  }
  if (matchGovernedToolCommand(tokens)) {
    return true
  }
  if (sub.text === 'dispatch') {
    return validateFlags(tokens, 3, DISPATCH_SPEC, true)
  }
  if (sub.text === 'model' || sub.text === 'configure') {
    return matchGovernedBotModelOrConfigureCommand(tokens, validateFlags)
  }
  if (sub.text === 'list') {
    return validateFlags(tokens, 3, BOT_LIST_SPEC, true)
  }
  if (sub.text === 'org' || sub.text === 'dept') {
    const action = tokens[3]
    if (!action || action.wasQuoted) {
      return false
    }
    if ((sub.text === 'org' && action.text === 'tree') || (sub.text === 'dept' && action.text === 'list')) {
      return validateFlags(tokens, 4, BOT_LIST_SPEC, true)
    }
    return false
  }
  if (sub.text === 'item') {
    const action = tokens[3]
    if (!action || action.wasQuoted) {
      return false
    }
    const entry = BOT_ITEM_SUB_SPECS[action.text]
    if (!entry) {
      return false
    }
    const arg4 = tokens[4]
    if (entry.allowPositionalId && arg4 && !arg4.text.startsWith('-')) {
      if (!BOT_ITEM_ID_PATTERN.test(arg4.text)) {
        return false
      }
      return validateFlags(tokens, 5, entry.spec, true)
    }
    return validateFlags(tokens, 4, entry.spec, true)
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
    return validateFlags(tokens, 4, spec, true)
  }
  if (sub.text === 'artifact') {
    const action = tokens[3]
    if (!action || action.wasQuoted) {
      return false
    }
    if (action.text === 'list') {
      return validateFlags(tokens, 4, ARTIFACT_LIST_SPEC, true)
    }
    if (action.text === 'show') {
      // Allow optional positional artifact ID (`pelago bot artifact show art_xxx [--json]`),
      // strictly matching `PELAGO_ARTIFACT_ID_PATTERN` (blocks PowerShell `@splat` / `--%`).
      const arg4 = tokens[4]
      if (arg4 && !arg4.text.startsWith('-')) {
        if (!PELAGO_ARTIFACT_ID_PATTERN.test(arg4.text)) {
          return false
        }
        return validateFlags(tokens, 5, ARTIFACT_SHOW_SPEC, true)
      }
      return validateFlags(tokens, 4, ARTIFACT_SHOW_SPEC, true)
    }
    return false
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
 * Strict UTF-8 single-command parser for all server-governed Pelago bot CLI operations:
 * `bot report|escalate|dispatch|list|org tree|dept list|item|delegation|artifact|model|configure`, and
 * an employee's own `automations create|edit|remove|run|cancel-run`, and `event rules upsert|toggle|remove`.
 */
export function isSafeSingleGovernedBotCommand(rawCommand: string): boolean {
  return matchGovernedCommand(rawCommand, true)
}

/**
 * Strict UTF-8 single-command parser for verified structured worker orchestration commands
 * (`orchestration send --type worker_done|escalation|status`, `task-update`, `check`, `ask`).
 */
export function isSafeSingleStructuredWorkerCommand(rawCommand: string): boolean {
  const tokens = parseGovernedTokens(rawCommand)
  if (!tokens || tokens.length < 3) {
    return false
  }
  const [bin, group] = tokens
  if (!bin || !group || bin.wasQuoted || group.wasQuoted) {
    return false
  }
  if (bin.text !== 'orca' && bin.text !== 'pelago' && bin.text !== 'orca-dev') {
    return false
  }
  return matchGovernedWorkspaceOrOrchestrationCommand(tokens, 'worker', validateFlags)
}

/**
 * Strict single-command allowlist for non-destructive local verification & local-branch git commands
 * executed inside an isolated git worktree worker (no shell chaining, no network/remote git, no `..`).
 */
export function isSafeIsolatedWorkerCheckCommand(rawCommand: string): boolean {
  const trimmed = rawCommand.trim()
  if (!trimmed || trimmed.length > 2_048) {
    return false
  }
  if (isSafeLocalGitCommitCommand(trimmed)) {
    return true
  }
  const tokens = tokenizeStrictSingleCommand(trimmed)
  return tokens ? matchIsolatedWorkerCheckTokens(tokens) : false
}

/**
 * Parses a validated governed `orca|pelago` CLI command (`bot ...`, `repo list`, `worktree ps`,
 * or `orchestration ...`) into a direct argv array (excluding binary name) for zero-shell execution.
 */
export function parseSafeGovernedCliCommandArgv(rawCommand: string): string[] | null {
  if (!matchGovernedCommand(rawCommand, true) && !isSafeSingleStructuredWorkerCommand(rawCommand)) {
    return null
  }
  const tokens = parseGovernedTokens(rawCommand)
  if (!tokens || tokens.length < 3) {
    return null
  }
  return tokens.slice(1).map((tok) => tok.text)
}

/** Backwards-compatible alias for `parseSafeGovernedCliCommandArgv`. */
export function parseSafeGovernedBotCommandArgv(rawCommand: string): string[] | null {
  return parseSafeGovernedCliCommandArgv(rawCommand)
}

