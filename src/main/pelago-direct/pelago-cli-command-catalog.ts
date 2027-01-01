// Resolves Pelago CLI argv words against the single command tier catalog in `pelago-cli-command-tiers.ts`.
import { CLI_BOOLEAN_FLAGS, CLI_GLOBAL_VALUE_FLAGS } from '../../shared/cli/cli-argument-boundary'
import { exceedsMaxRunsPerHourFromInputs } from '../../shared/automations/scheduling/automation-schedule-frequency'
import { asksForCliHelp } from '../bots/bot-look-around-read-commands'
import {
  PELAGO_CLI_COMMAND_ALIASES,
  PELAGO_CLI_COMMAND_GROUPS,
  PELAGO_CLI_COMMAND_TIERS,
  type PelagoCliCommandTier
} from './pelago-cli-command-tiers'

export {
  PELAGO_CLI_COMMAND_ALIASES,
  PELAGO_CLI_COMMAND_GROUPS,
  PELAGO_CLI_COMMAND_TIERS,
  type PelagoCliCommandTier
}

const PASSTHROUGH_ROOTS = new Set(['claude-teams', 'agent-teams-tmux', 'open-url'])
const READ_PROBE_ROOTS = new Set([
  'bot', 'automations', 'event', 'webhooks', 'skills', 'repo', 'worktree', 'project', 'reference'
])
const READ_PROBE_LEAVES = new Set(['status', 'list', 'show', 'get'])
const REMOTE_OR_MUTATING_VIEW_FLAG_RE = /^--(?:join|download|out|offer|include-remote)(?:=|$)/
const BOT_CREATE_OWNER_FLAG_RE = /^--(?:offer|on|template|worktree)(?:=|$)/
const ORCHESTRATION_REMOTE_FLAG_RE = /^--(?:on|on-client)(?:=|$)/
const WORKER_START_UNSAFE_FLAG_RE = /^--(?:on|on-client|setup|setup-source|terminal)(?:=|$)/
const AUTOMATION_OWNER_FLAG_RE =
  /^--(?:precheck|on|provider|agent|model|effort|extra-agent-args|setup|repo|workspace|project|project-host-setup)(?:=|$)/
const PLAIN_CMD_WORD_RE = /^[a-z][a-z0-9-]*$/

function allFlagValues(args: readonly string[], name: string): string[] {
  const prefix = `--${name}=`
  const found: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i]!
    if (word === `--${name}` && i + 1 < args.length) {
      found.push(args[i + 1]!)
      i += 1
    } else if (word.startsWith(prefix)) {
      found.push(word.slice(prefix.length))
    }
  }
  return found
}

export type ResolvedPelagoCliCommand =
  | { kind: 'command'; key: string; tier: PelagoCliCommandTier; matchedLength: number }
  | { kind: 'group-help'; key: string }
  | { kind: 'unknown-read-probe'; key: string }

function hasGlobalRemoteFlag(args: readonly string[]): boolean {
  return args.some((word) =>
    CLI_GLOBAL_VALUE_FLAGS.some((flag) => word === `--${flag}` || word.startsWith(`--${flag}=`))
  )
}

function cliPositionalWords(args: readonly string[]): string[] {
  const positional: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i]!
    if (!word.startsWith('--')) {
      positional.push(word)
    } else if (
      !word.includes('=') &&
      !CLI_BOOLEAN_FLAGS.has(word.slice(2)) &&
      i + 1 < args.length &&
      !args[i + 1]!.startsWith('--')
    ) {
      i += 1
    }
  }
  return positional
}

function singleFlagValue(args: readonly string[], name: string): string | null {
  const prefix = `--${name}=`
  let found: string | null = null
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i]!
    if (word === `--${name}`) {
      if (found !== null || i + 1 >= args.length) {
        return null
      }
      found = args[i + 1]!
      i += 1
    } else if (word.startsWith(prefix)) {
      if (found !== null) {
        return null
      }
      found = word.slice(prefix.length)
    }
  }
  return found
}

/** Words that name no command at all: running them does nothing, and nobody has to be asked about it. Returns the
 *  commands that were probably meant; null when the words do name one, or lead somewhere this table does not know. */
export function meantPelagoCommands(args: readonly string[]): string[] | null {
  const words: string[] = []
  for (const word of args) {
    if (!PLAIN_CMD_WORD_RE.test(word) || words.length === 4) {
      break
    }
    words.push(word)
  }
  if (words.length === 0 || hasGlobalRemoteFlag(args) || PASSTHROUGH_ROOTS.has(words[0]!)) {
    return null
  }
  const isKnown = words.some((_, i) => {
    const start = words.slice(0, i + 1).join(' ')
    return Object.hasOwn(PELAGO_CLI_COMMAND_TIERS, start) || Object.hasOwn(PELAGO_CLI_COMMAND_ALIASES, start)
  })
  if (isKnown) {
    return null
  }
  const keys = Object.keys(PELAGO_CLI_COMMAND_TIERS)
  const asked = words.join(' ')
  const exact = keys.filter((key) => key.endsWith(` ${asked}`))
  const near = keys.filter((key) => {
    const parts = key.split(' ')
    return words.length > 1 && parts.includes(words[0]!) && parts.at(-1) === words.at(-1)
  })
  const sameGroup = keys.filter((key) => key.split(' ').at(-2) === words.at(-2))
  return [...new Set([...exact, ...near, ...sameGroup])].slice(0, 4)
}

const OWNERS_PAGES = new Set([
  'tab list', 'tab show', 'tab current', 'tab annotations', 'snapshot', 'screenshot', 'full-screenshot', 'find', 'get', 'is', 'console', 'network',
  'browser status', 'browser tabs', 'browser snapshot', 'browser screenshot'
])

/** Views that show what is private to others. An employee has commands of its own for the same need, so it is sent
 *  there and the owner is not asked to open everybody's conversations or their own pages for one look. */
export function showsWhatIsPrivate(args: readonly string[]): 'conversations' | 'pages' | null {
  const resolved = resolvePelagoCliCommand(args)
  const key = resolved?.kind === 'command' ? resolved.key : ''
  return key === 'search' ? 'conversations' : OWNERS_PAGES.has(key) ? 'pages' : null
}

/** Classifies argv words following `pelago`/`orca`/`orca-dev`. Returns null when unrecognized or unsafe. */
export function resolvePelagoCliCommand(args: readonly string[]): ResolvedPelagoCliCommand | null {
  if (args.length === 0) {
    return { kind: 'group-help', key: '' }
  }
  if (
    hasGlobalRemoteFlag(args) ||
    PASSTHROUGH_ROOTS.has(args[0]!) ||
    (args[0] === 'mcp' && args[1] === 'stdio-bridge') ||
    (args.length === 1 && /^https?:\/\//i.test(args[0]!))
  ) {
    return null
  }
  if (asksForCliHelp(args)) {
    return { kind: 'group-help', key: 'help' }
  }
  const maxPrefix = Math.min(4, args.length)
  for (let len = maxPrefix; len >= 1; len -= 1) {
    const slice = args.slice(0, len)
    if (!slice.every((word) => PLAIN_CMD_WORD_RE.test(word))) {
      continue
    }
    const candidate = slice.join(' ')
    const key = Object.hasOwn(PELAGO_CLI_COMMAND_TIERS, candidate)
      ? candidate
      : Object.hasOwn(PELAGO_CLI_COMMAND_ALIASES, candidate)
        ? PELAGO_CLI_COMMAND_ALIASES[candidate]!
        : null
    if (!key) {
      continue
    }
    let tier = PELAGO_CLI_COMMAND_TIERS[key]!
    const rest = args.slice(len)
    if (
      tier === 'view' &&
      (rest.some((word) => REMOTE_OR_MUTATING_VIEW_FLAG_RE.test(word)) ||
        (key === 'bot tools' && cliPositionalWords(rest).length > 0) ||
        (key === 'bot chats' && cliPositionalWords(rest).includes('open')))
    ) {
      tier = 'owner'
    }
    if (
      (key === 'orchestration send' ||
        key === 'orchestration reply' ||
        key === 'orchestration request-show' ||
        key === 'orchestration worker-list') &&
      rest.some((word) => ORCHESTRATION_REMOTE_FLAG_RE.test(word))
    ) {
      tier = 'owner'
    }
    if (key === 'bot card upsert' && rest.some((word) => word === '--pin' || word.startsWith('--pin='))) {
      tier = 'owner'
    }
    if (key === 'bot tools connect' && rest.some((word) => word === '--finish' || word.startsWith('--finish='))) {
      tier = 'owner'
    }
    if (key === 'bot create' && rest.some((word) => BOT_CREATE_OWNER_FLAG_RE.test(word))) {
      tier = 'owner'
    }
    if (key === 'event rules upsert' && rest.some((word) => word === '--file' || word.startsWith('--file='))) {
      tier = 'owner'
    }
    if (key === 'automations create' || key === 'automations edit') {
      const resultsTo = allFlagValues(rest, 'results-to')
      const triggers = [...allFlagValues(rest, 'trigger'), ...allFlagValues(rest, 'schedule')]
      const times = allFlagValues(rest, 'time')
      if (
        rest.some((word) => AUTOMATION_OWNER_FLAG_RE.test(word)) ||
        resultsTo.some((place) => place !== 'chat' && place !== 'none') ||
        exceedsMaxRunsPerHourFromInputs({ triggers, times, day: singleFlagValue(rest, 'day') })
      ) {
        tier = 'owner'
      }
    }
    if (key === 'orchestration worker-start') {
      const wt = singleFlagValue(rest, 'worktree')
      const agent = singleFlagValue(rest, 'agent')
      if (
        rest.some((word) => WORKER_START_UNSAFE_FLAG_RE.test(word)) ||
        (wt !== 'new-child' && wt !== 'new-top-level') ||
        agent !== 'pelago-direct'
      ) {
        tier = 'owner'
      }
    }
    return { kind: 'command', key, tier, matchedLength: len }
  }
  if (args.every((word) => PLAIN_CMD_WORD_RE.test(word))) {
    const joined = args.join(' ')
    if (PELAGO_CLI_COMMAND_GROUPS.has(joined)) {
      return { kind: 'group-help', key: joined }
    }
  }
  const withoutJson = args.filter((word) => word !== '--json')
  if (
    withoutJson.length >= 2 &&
    withoutJson.every((word) => PLAIN_CMD_WORD_RE.test(word)) &&
    READ_PROBE_ROOTS.has(withoutJson[0]!) &&
    READ_PROBE_LEAVES.has(withoutJson.at(-1)!) &&
    PELAGO_CLI_COMMAND_GROUPS.has(withoutJson.slice(0, -1).join(' '))
  ) {
    return { kind: 'unknown-read-probe', key: withoutJson.join(' ') }
  }
  return null
}
