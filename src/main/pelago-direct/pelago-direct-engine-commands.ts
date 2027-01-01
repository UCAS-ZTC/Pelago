// Commands that are, for an employee on another engine, what a native tool is on Pelago Direct: the host runs
// them for a verified employee turn and holds them to the rules of that tool. Read as strictly as the others.
import { otherEmployeeFolderShellLookRefusal } from '../employee-actions/employee-other-bot-shell-look'
import {
  checkPelagoCommandFilePaths,
  type CheckedPelagoCommandPaths
} from './pelago-cli-command-check'
import { parseGovernedTokens, validateGovernedFlags } from './pelago-direct-command-tokenizer'
import {
  evaluateEmployeeToolCommandFiles,
  type EmployeeToolCommandFileCheck
} from './pelago-direct-path-refusal'
import { type DirectReadScope, isPlainCommandFilePath } from './pelago-direct-plain-read'
export type { EmployeeToolCommandFileCheck }
import type { GovernedFlagSpec, GovernedParsedToken } from './pelago-direct-worker-command'

const spec = (values: string, switches = ''): GovernedFlagSpec => ({
  valueFlags: new Set(values.split(' ').filter(Boolean).map((name) => `--${name}`)),
  boolFlags: new Set(`json ${switches}`.trim().split(' ').map((name) => `--${name}`))
})

/** Files are read by the host, inside the employee's folders, never by the command itself. */
const TOOL_COMMANDS: ReadonlyMap<string, GovernedFlagSpec> = new Map([
  ['approval decide', spec('id decision keep note', 'whole-task')],
  ['approval request', spec('kind what why')],
  ['im send-file', spec('file caption channel')],
  ['vault list', spec('')],
  ['vault request', spec('credential url method body headers-json save-to from')],
  ['company-tool add', spec('from')],
  ['server run', spec('server command folder timeout from')],
  ['server copy', spec('server upload download to from')],
  ['doc read', spec('file start-page end-page sheet-name start-line end-line', 'outline-only exact-pages')],
  ['doc write', spec('file from title')],
  ['doc edit', spec('file changes save-as')],
  ['doc check', spec('file artifacts sources', 'visual-qa')],
  ['doc undo', spec('file steps', 'list redo even-if-changed')],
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
  ['overview', spec('')],
  ['checkup', spec('', 'refresh')],
  ['runs', spec('kind bot outcome range query limit cursor')],
  ['emergency-stop', spec('action held reason', 'keep-running')]
])

const REPLY = spec('id body run from retry-request')
const WORKFLOW_RUN = spec('input input-file worktree', 'dry-run-sinks wait')
const WORKFLOW_ID_RE = /^[\p{L}\p{N}][\p{L}\p{N}_-]{0,99}$/u

function isOwnCli(token: GovernedParsedToken | undefined): boolean {
  return token !== undefined && !token.wasQuoted && /^(?:pelago|orca|orca-dev)$/.test(token.text)
}

function matchedToolCommandKey(
  tokens: readonly GovernedParsedToken[]
): { key: string; startIdx: number } | null {
  if (tokens[1]?.text !== 'bot' || tokens[1]?.wasQuoted || tokens[2]?.wasQuoted) {
    return null
  }
  const singleFlags = tokens[2] ? SINGLE_WORD_TOOL_COMMANDS.get(tokens[2].text) : undefined
  if (singleFlags !== undefined) {
    return validateGovernedFlags(tokens, 3, singleFlags, true)
      ? { key: `bot ${tokens[2]!.text}`, startIdx: 3 }
      : null
  }
  const sub = `${tokens[2]?.text} ${tokens[3]?.text}`
  const flags = TOOL_COMMANDS.get(sub)
  return flags !== undefined &&
    tokens[3]?.wasQuoted === false &&
    validateGovernedFlags(tokens, 4, flags, true)
    ? { key: `bot ${sub}`, startIdx: 4 }
    : null
}

export function matchGovernedToolCommand(tokens: readonly GovernedParsedToken[]): boolean {
  return matchedToolCommandKey(tokens) !== null
}

/** Such a command brings its own sheet where the rules ask for one, so running it needs none. */
export function isEmployeeToolCommand(command: string): boolean {
  const tokens = parseGovernedTokens(command)
  return tokens !== null && isOwnCli(tokens[0]) && matchGovernedToolCommand(tokens)
}

/**
 * Inspects an employee-tool CLI command's file-path flags:
 * - `undefined`: not an employee-tool command (or non-owner turn)
 * - `null`: in-folder sensitive file on `bot doc read` (still asks owner) or disallowed flag
 * - `{ ok: true, ... }`: all paths are inside allowed folders
 * - `{ ok: false, reason }`: path cannot work even if owner approves; refuse directly with allowed folders.
 */
export function inspectEmployeeToolCommandFiles(
  command: string,
  scope: DirectReadScope
): EmployeeToolCommandFileCheck | null | undefined {
  const tokens = parseGovernedTokens(command)
  if (!tokens || !isOwnCli(tokens[0])) {
    return undefined
  }
  const matched = matchedToolCommandKey(tokens)
  if (!matched || scope.actsForOwner !== true) {
    return undefined
  }
  const argWords = tokens.slice(matched.startIdx).map((tok) => tok.text)
  return evaluateEmployeeToolCommandFiles(matched.key, argWords, scope, tokens, matched.startIdx)
}

/** Direct refusal reason when an employee-tool command targets a path it can never read or write; null otherwise. */
export function employeeToolCommandPathRefusal(
  command: string,
  scope: DirectReadScope
): string | null {
  const checked = inspectEmployeeToolCommandFiles(command, scope)
  return checked && !checked.ok && !checked.askExternal ? checked.reason : null
}

/** Direct refusal for employee-tool path escapes or read-only shell looks into other employees' private folders. */
export function directBotShellPathRefusal(
  command: string,
  cwd: string | undefined,
  scope: DirectReadScope & {
    isStructuredWorkerSession?: boolean
    isIsolatedStep?: boolean
    platform?: NodeJS.Platform
  }
): string | null {
  return (
    employeeToolCommandPathRefusal(command, scope) ??
    otherEmployeeFolderShellLookRefusal(command, cwd, scope)
  )
}

/**
 * Validates file-path flags on an employee-tool CLI command against `scope`.
 * Returns `undefined` when `command` is not an employee-tool command, `null` when a path escapes
 * allowed folders, or the validated read/write paths when safe.
 */
export function employeeToolCommandFiles(
  command: string,
  scope: DirectReadScope
): CheckedPelagoCommandPaths | null | undefined {
  const tokens = parseGovernedTokens(command)
  if (!tokens || !isOwnCli(tokens[0])) {
    return undefined
  }
  const matched = matchedToolCommandKey(tokens)
  if (!matched) {
    return undefined
  }
  const argWords = tokens.slice(matched.startIdx).map((tok) => tok.text)
  return checkPelagoCommandFilePaths(matched.key, argWords, scope, tokens, matched.startIdx)
}

function matchReplyTokens(tokens: readonly GovernedParsedToken[]): boolean {
  return (
    tokens[1]?.text === 'orchestration' &&
    tokens[2]?.text === 'reply' &&
    !tokens[1].wasQuoted &&
    !tokens[2].wasQuoted &&
    validateGovernedFlags(tokens, 3, REPLY, true)
  )
}

/** What Pelago Direct does with `teammate_reply` and `pipeline_run`, which it may not do from a shell. */
export function matchGovernedMessageOrWorkflowCommand(command: string): boolean {
  const tokens = parseGovernedTokens(command)
  if (!tokens || !isOwnCli(tokens[0]) || tokens.slice(1, 3).some(({ wasQuoted }) => wasQuoted)) {
    return false
  }
  if (matchReplyTokens(tokens)) {
    return true
  }
  const [, group, sub, action, id] = tokens
  return (
    group?.text === 'bot' &&
    sub?.text === 'pipeline' &&
    action?.text === 'run' &&
    id !== undefined &&
    WORKFLOW_ID_RE.test(id.text) &&
    validateGovernedFlags(tokens, 5, WORKFLOW_RUN, true) &&
    !tokens.slice(5).some((tok) => !tok.wasQuoted && (tok.text === '--input-file' || tok.text.startsWith('--input-file=')))
  )
}

/** Same as `matchGovernedMessageOrWorkflowCommand`, plus `--body-file` on `orchestration reply` and `--input-file` on `bot pipeline run` inside allowed folders. */
export function matchGovernedReplyOrWorkflowFiles(
  command: string,
  scope: DirectReadScope
): { opens: string[] } | null {
  if (matchGovernedMessageOrWorkflowCommand(command)) {
    return { opens: [] }
  }
  const tokens = parseGovernedTokens(command)
  if (!tokens || !isOwnCli(tokens[0]) || scope.actsForOwner !== true) {
    return null
  }
  const [, group, sub, action, id] = tokens
  if (
    !group?.wasQuoted &&
    !sub?.wasQuoted &&
    !action?.wasQuoted &&
    group?.text === 'bot' &&
    sub?.text === 'pipeline' &&
    action?.text === 'run' &&
    id !== undefined &&
    WORKFLOW_ID_RE.test(id.text) &&
    validateGovernedFlags(tokens, 5, WORKFLOW_RUN, true)
  ) {
    const argWords = tokens.slice(5).map((tok) => tok.text)
    const checked = checkPelagoCommandFilePaths('bot pipeline run', argWords, scope, tokens, 5)
    return checked ? { opens: checked.opens } : null
  }
  const files: string[] = []
  const rewritten: GovernedParsedToken[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (!tok.wasQuoted && tok.text === '--body-file') {
      const next = tokens[i + 1]
      if (!next) {
        return null
      }
      files.push(next.text)
      rewritten.push({ ...tok, text: '--body' }, { ...next, text: 'text' })
      i += 1
      continue
    }
    if (
      tok.text.startsWith('--body-file=') &&
      (!tok.wasQuoted || tok.firstQuoteOffset >= '--body-file='.length)
    ) {
      files.push(tok.text.slice('--body-file='.length))
      rewritten.push({ text: '--body=text', wasQuoted: false, firstQuoteOffset: -1 })
      continue
    }
    rewritten.push(tok)
  }
  return files.length > 0 &&
    files.every((path) => path.length > 0 && !/^[-~]/.test(path) && isPlainCommandFilePath(path, scope, 'read')) &&
    matchReplyTokens(rewritten)
    ? { opens: files }
    : null
}
