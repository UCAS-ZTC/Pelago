// Commands that are, for an employee on another engine, what a native tool is on Pelago Direct: the host runs
// them for a verified employee turn and holds them to the rules of that tool. Read as strictly as the others.
import { parseGovernedTokens, validateGovernedFlags } from './pelago-direct-command-tokenizer'
import type { GovernedFlagSpec, GovernedParsedToken } from './pelago-direct-worker-command'

const spec = (values: string, switches = ''): GovernedFlagSpec => ({
  valueFlags: new Set(values.split(' ').filter(Boolean).map((name) => `--${name}`)),
  boolFlags: new Set(`json ${switches}`.trim().split(' ').map((name) => `--${name}`))
})

/** Files are read by the host, inside the employee's folders, never by the command itself. */
const TOOL_COMMANDS: ReadonlyMap<string, GovernedFlagSpec> = new Map([
  ['approval decide', spec('id decision keep note', 'whole-task')],
  ['im send-file', spec('file caption channel')],
  ['vault list', spec('')],
  ['vault request', spec('credential url method body headers-json save-to from')],
  ['company-tool add', spec('from')],
  ['server run', spec('server command folder timeout from')],
  ['server copy', spec('server upload download to from')],
  ['doc write', spec('file from title')],
  ['doc check', spec('file artifacts sources', 'visual-qa')],
  ['email draft', spec('to cc subject body from in-reply-to source-email-id')],
  ['a2a list', spec('refresh')],
  ['a2a delegate', spec('peer prompt from skill context-json timeout')],
  ['web search', spec('query domain max from')],
  ['web read', spec('url from max-chars start-page end-page sheet-name', 'render no-save-evidence')],
  ['browser open', spec('url from wait-ms')],
  ['browser snapshot', spec('max-chars')],
  ['browser click', spec('ref wait-ms')],
  ['browser type', spec('ref value from wait-ms', 'submit no-clear')],
  ['browser scroll', spec('direction pixels ref wait-ms')],
  ['browser screenshot', spec('label out')],
  ['ref show', spec('uri', 'full')]
])

const SINGLE_WORD_TOOL_COMMANDS: ReadonlyMap<string, GovernedFlagSpec> = new Map([
  ['overview', spec('')]
])

const REPLY = spec('id body run')
const WORKFLOW_RUN = spec('input worktree', 'dry-run-sinks wait')
const WORKFLOW_ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,99}$/u

function isOwnCli(token: GovernedParsedToken | undefined): boolean {
  return token !== undefined && !token.wasQuoted && /^(?:pelago|orca|orca-dev)$/.test(token.text)
}

export function matchGovernedToolCommand(tokens: readonly GovernedParsedToken[]): boolean {
  if (tokens[1]?.text !== 'bot' || tokens[1]?.wasQuoted || tokens[2]?.wasQuoted) {
    return false
  }
  const singleFlags = tokens[2] ? SINGLE_WORD_TOOL_COMMANDS.get(tokens[2].text) : undefined
  if (singleFlags !== undefined) {
    return validateGovernedFlags(tokens, 3, singleFlags, true)
  }
  const flags = TOOL_COMMANDS.get(`${tokens[2]?.text} ${tokens[3]?.text}`)
  return (
    flags !== undefined &&
    tokens[3]?.wasQuoted === false &&
    validateGovernedFlags(tokens, 4, flags, true)
  )
}

/** Such a command brings its own sheet where the rules ask for one, so running it needs none. */
export function isEmployeeToolCommand(command: string): boolean {
  const tokens = parseGovernedTokens(command)
  return tokens !== null && isOwnCli(tokens[0]) && matchGovernedToolCommand(tokens)
}

/** What Pelago Direct does with `teammate_reply` and `pipeline_run`, which it may not do from a shell. */
export function matchGovernedMessageOrWorkflowCommand(command: string): boolean {
  const tokens = parseGovernedTokens(command)
  if (!tokens || !isOwnCli(tokens[0]) || tokens.slice(1, 3).some(({ wasQuoted }) => wasQuoted)) {
    return false
  }
  const [, group, sub, action, id] = tokens
  if (group?.text === 'orchestration') {
    return sub?.text === 'reply' && validateGovernedFlags(tokens, 3, REPLY, true)
  }
  return (
    group?.text === 'bot' &&
    sub?.text === 'pipeline' &&
    action?.text === 'run' &&
    id !== undefined &&
    WORKFLOW_ID_RE.test(id.text) &&
    validateGovernedFlags(tokens, 5, WORKFLOW_RUN, true)
  )
}
