// Strict single-command validator for `host`-tier Pelago CLI commands whose host RPC enforces
// employee authority directly (own card/artifact/memory/workflow/event-rule mutations, schedule,
// return, and custom event emission). Passes only in balanced mode (never strict/approval).
import { PELAGO_ARTIFACT_ID_PATTERN } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { checkPelagoCommandFilePaths } from './pelago-cli-command-check'
import {
  BOT_COMPANY_SETTINGS_THREE_WORD_SPECS,
  BOT_COMPANY_SETTINGS_TWO_WORD_SPECS
} from './pelago-cli-company-settings-specs'
import { parseGovernedTokens, validateGovernedFlags } from './pelago-direct-command-tokenizer'
import type { DirectReadScope } from './pelago-direct-plain-read'
import { toolCallerName } from '../mcp-servers/tool-caller-scope'
import type { GovernedFlagSpec, GovernedParsedToken } from './pelago-direct-worker-command'

const spec = (values: string, switches = ''): GovernedFlagSpec => ({
  valueFlags: new Set(values.split(' ').filter(Boolean).map((name) => `--${name}`)),
  boolFlags: new Set(`json ${switches}`.trim().split(' ').map((name) => `--${name}`))
})

type HostPositionalKind =
  | 'card-id'
  | 'artifact-id'
  | 'workflow-id'
  | 'event-type'
  | 'topic-name'
  | 'tool-name'

type HostCommandSpec = {
  key: string
  flags: GovernedFlagSpec
  positional?: HostPositionalKind
  /** Runs freely only with exactly one name, and only for the employee that runs it. */
  oneNameForItself?: true
}

const CARD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/
const TOPIC_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
const WORKFLOW_ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,99}$/u
const EVENT_TYPE_RE = /^[A-Za-z][A-Za-z0-9._-]{0,127}$/

const BOT_TWO_WORD_HOST_SPECS: ReadonlyMap<string, HostCommandSpec> = new Map<
  string,
  HostCommandSpec
>([
  ...BOT_COMPANY_SETTINGS_TWO_WORD_SPECS,
  [
    // Shows the owner a card in the employee's own chat. The card is the question; nothing is connected before it.
    'connectors',
    {
      key: 'bot connectors',
      flags: spec('offer workspace')
    }
  ],
  [
    'return',
    {
      key: 'bot return',
      flags: spec('data json-payload file run-id')
    }
  ],
  [
    'run-result',
    {
      key: 'bot run-result',
      flags: spec('result summary needs run-id deliverable')
    }
  ]
])

const BOT_THREE_WORD_HOST_SPECS: ReadonlyMap<string, HostCommandSpec> = new Map<
  string,
  HostCommandSpec
>([
  ...BOT_COMPANY_SETTINGS_THREE_WORD_SPECS,
  [
    'card remove',
    {
      key: 'bot card remove',
      flags: spec('card-id bot', 'shared'),
      positional: 'card-id'
    }
  ],
  [
    // Tries a tool of the company again, and brings the owner a sign-in button. The owner signs in, never the employee.
    'tools connect',
    {
      key: 'bot tools connect',
      flags: spec('name bot'),
      positional: 'tool-name',
      oneNameForItself: true
    }
  ],
  [
    'artifact remove',
    {
      key: 'bot artifact remove',
      flags: spec('artifact-id'),
      positional: 'artifact-id'
    }
  ],
  [
    'artifact rm',
    {
      key: 'bot artifact remove',
      flags: spec('artifact-id'),
      positional: 'artifact-id'
    }
  ],
  [
    'shared-memory forget',
    {
      key: 'bot shared-memory forget',
      flags: spec('fact bot')
    }
  ],
  [
    'shared-memory undo',
    {
      key: 'bot shared-memory undo',
      flags: spec('id reason')
    }
  ],
  [
    'memory forget',
    {
      key: 'bot memory forget',
      flags: spec('fact bot')
    }
  ],
  [
    'pipeline remove',
    {
      key: 'bot pipeline remove',
      flags: spec('pipeline-id reason'),
      positional: 'workflow-id'
    }
  ],
  [
    'pipeline rm',
    {
      key: 'bot pipeline remove',
      flags: spec('pipeline-id reason'),
      positional: 'workflow-id'
    }
  ],
  [
    'pipeline schedule',
    {
      key: 'bot pipeline schedule',
      flags: spec('pipeline-id cron tz reason', 'off'),
      positional: 'workflow-id'
    }
  ]
])

const EVENT_TWO_WORD_HOST_SPECS: ReadonlyMap<string, HostCommandSpec> = new Map([
  [
    'emit',
    {
      key: 'event emit',
      flags: spec('type payload result file subject correlation-id'),
      positional: 'event-type'
    }
  ]
])

function isOwnCli(token: GovernedParsedToken | undefined): boolean {
  return token !== undefined && !token.wasQuoted && /^(?:pelago|orca|orca-dev)$/.test(token.text)
}

function isValidPositional(kind: HostPositionalKind, token: GovernedParsedToken): boolean {
  if (!token.wasQuoted && (token.text.startsWith('@') || token.text === '--%')) {
    return false
  }
  switch (kind) {
    case 'card-id':
      return CARD_ID_RE.test(token.text)
    case 'artifact-id':
      return PELAGO_ARTIFACT_ID_PATTERN.test(token.text)
    case 'workflow-id':
      return WORKFLOW_ID_RE.test(token.text)
    case 'event-type':
      return EVENT_TYPE_RE.test(token.text) && !token.text.includes('..')
    case 'tool-name':
      return token.text.trim().length > 0 && token.text.length <= 200
    case 'topic-name':
      return TOPIC_NAME_RE.test(token.text) && !token.text.includes('..')
  }
}

function valuesOf(tokens: readonly GovernedParsedToken[], flag: string): string[] {
  return tokens.flatMap(({ text }, index) =>
    text === flag ? [tokens[index + 1]?.text ?? ''] : text.startsWith(`${flag}=`) ? [text.slice(flag.length + 1)] : []
  )
}

function isOneNameForItself(
  positional: GovernedParsedToken | null,
  flags: readonly GovernedParsedToken[],
  botId: string | undefined
): boolean {
  const names = [...(positional ? [positional.text] : []), ...valuesOf(flags, '--name')]
  const own = botId === undefined ? [] : [botId, toolCallerName(botId)]
  return names.length === 1 && valuesOf(flags, '--bot').every((bot) => own.includes(bot))
}

function resolveHostSpec(
  tokens: readonly GovernedParsedToken[]
): { entry: HostCommandSpec; flagStartIdx: number } | null {
  const group = tokens[1]
  const sub = tokens[2]
  if (!isOwnCli(tokens[0]) || !group || !sub || group.wasQuoted || sub.wasQuoted) {
    return null
  }
  if (group.text === 'event') {
    const entry = EVENT_TWO_WORD_HOST_SPECS.get(sub.text)
    return entry ? { entry, flagStartIdx: 3 } : null
  }
  if (group.text !== 'bot') {
    return null
  }
  const twoWord = BOT_TWO_WORD_HOST_SPECS.get(sub.text)
  if (twoWord) {
    return { entry: twoWord, flagStartIdx: 3 }
  }
  const action = tokens[3]
  if (!action || action.wasQuoted) {
    return null
  }
  const threeWord = BOT_THREE_WORD_HOST_SPECS.get(`${sub.text} ${action.text}`)
  return threeWord ? { entry: threeWord, flagStartIdx: 4 } : null
}

/**
 * True when `command` is a single strict `pelago|orca|orca-dev bot run-result` reporting command.
 * Reporting an active run's outcome is never a governed action and passes in all modes and triggers.
 */
export function isPelagoBotRunResultShellCommand(command: string): boolean {
  const tokens = parseGovernedTokens(command)
  if (!tokens) {
    return false
  }
  const resolved = resolveHostSpec(tokens)
  if (!resolved || resolved.entry.key !== 'bot run-result') {
    return false
  }
  return validateGovernedFlags(tokens, resolved.flagStartIdx, resolved.entry.flags, true)
}

/**
 * Matches a single `host`-tier Pelago CLI command with strict flag and path validation.
 * `bot run-result` is pure reporting and passes even in strict/approval mode and external triggers.
 */
export function matchCatalogHostCommand(
  command: string,
  scope: DirectReadScope
): { opens: string[]; strictModeAllowed: boolean } | null {
  const tokens = parseGovernedTokens(command)
  if (!tokens) {
    return null
  }
  const resolved = resolveHostSpec(tokens)
  if (!resolved) {
    return null
  }
  const isRunResult = resolved.entry.key === 'bot run-result'
  if (!isRunResult && scope.actsForOwner !== true) {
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
  const positional = startIdx > flagStartIdx ? tokens[flagStartIdx]! : null
  if (entry.oneNameForItself && !isOneNameForItself(positional, tokens.slice(startIdx), scope.botId)) {
    return null
  }
  const argWords = tokens.slice(startIdx).map((tok) => tok.text)
  const checked = checkPelagoCommandFilePaths(entry.key, argWords, scope, tokens, startIdx)
  if (!checked) {
    return null
  }
  return { opens: checked.opens, strictModeAllowed: isRunResult }
}
