// A `pelago bot ...` command an employee may run freely, refused only for how its text is written. The owner
// cannot judge that, so the model is told how to write it. The command is never run in its repaired form.
import { meantPelagoCommands } from './pelago-cli-command-catalog'
import { matchGovernedCollabCommand } from './pelago-direct-bot-collab-commands'
import { isSafeSingleGovernedBotCommand } from './pelago-direct-bot-report-command'
import { isGovernedBotCommand } from './pelago-direct-bot-text-file'
import { parseGovernedTokens } from './pelago-direct-command-tokenizer'
import { PELAGO_KEPT_SECRET_REFS_IN_TEXT } from '../../shared/ztc-bots/pelago-company-tool'
import {
  isEmployeeToolCommand,
  matchGovernedReplyOrWorkflowFiles
} from './pelago-direct-engine-commands'
import type { DirectReadScope } from './pelago-direct-plain-read'

const isGoverned = (
  command: string,
  scope?: DirectReadScope,
  onOtherEngine = false
): boolean =>
  scope
    ? isGovernedBotCommand(command, scope) ||
      (onOtherEngine &&
        (matchGovernedCollabCommand(command, scope, { includeOtherEngineOnly: true }) !== null ||
          matchGovernedReplyOrWorkflowFiles(command, scope) !== null))
    : isSafeSingleGovernedBotCommand(command) || isEmployeeToolCommand(command)

/** JSON written straight into the command, in single quotes. */
const INLINE_JSON_RE = /'\s*[[{][^']*[\]}]\s*'/g
export const BOT_COMMAND_JSON_REASON =
  'Nothing was run. The JSON in this command holds signs a shell may read as its own. Write the JSON into a file in your workspace and pass that file instead (`--claims-file <path>` or `--file <path>`; `--help` shows which one).'
const NON_REWRITABLE_INJECTION_RE = /\$\(|\$\{|\x60|\\["']/

function withoutUnsafeText(command: string): string {
  return command
    .replace(/\\{2,}/g, '/')
    .replace(/[\r\n\t\u00a0]+/g, ' ')
    .replace(/[&|<>^!$%\u2018-\u201f\u2032\u2033]/g, '')
}

/** `--body Check the list` reads as the text `Check` and two stray words: the command with such texts in quotes,
 *  or null when that is not what is wrong with it. */
function withLooseTextsQuoted(command: string): string | null {
  const tokens = parseGovernedTokens(command.replace(/[()[\]{}*?#~]/g, ''))
  if (!tokens) {
    return null
  }
  const parts: string[] = []
  let hasLooseText = false
  for (let i = 0; i < tokens.length; i += 1) {
    const { text, wasQuoted } = tokens[i]!
    parts.push(wasQuoted ? `"${text}"` : text)
    if (wasQuoted || !text.startsWith('--') || text.includes('=')) {
      continue
    }
    const words: string[] = []
    while (i + 1 < tokens.length && !tokens[i + 1]!.wasQuoted && !tokens[i + 1]!.text.startsWith('--')) {
      words.push(tokens[(i += 1)]!.text)
    }
    if (words.length > 0) {
      hasLooseText ||= words.length > 1
      parts.push(`"${words.join(' ')}"`)
    }
  }
  return hasLooseText ? parts.join(' ') : null
}

/** Switches these commands do have, but which are the owner's to allow: asking for them is no mistake. */
export const OWNER_SWITCHES: ReadonlySet<string> = new Set([
  '--file',
  '--pin',
  '--offer',
  '--on',
  '--template',
  '--worktree',
  '--pipeline-id'
])

/** Switches the command does not have, when they are all that is wrong with it. */
function unknownSwitches(
  command: string,
  scope?: DirectReadScope,
  onOtherEngine = false
): string[] {
  const tokens = parseGovernedTokens(command)
  if (!tokens || tokens[1]?.text !== 'bot') {
    return []
  }
  const quoted = tokens.map(({ text, wasQuoted }) => (wasQuoted ? `"${text}"` : text))
  const first = tokens.findIndex(({ text, wasQuoted }) => !wasQuoted && text.startsWith('--'))
  if (first < 3) {
    return []
  }
  const base = quoted.slice(0, first).join(' ')
  const known: string[] = []
  const unknown: string[] = []
  for (let i = first; i < tokens.length; ) {
    let end = i + 1
    while (end < tokens.length && (tokens[end]!.wasQuoted || !tokens[end]!.text.startsWith('--'))) {
      end += 1
    }
    const [name = ''] = tokens[i]!.text.split('=')
    const isKnown = ['', ' 3', ' a.md'].some((value) =>
      isGoverned(`${base} ${name}${value}`, scope, onOtherEngine)
    )
    if (isKnown || OWNER_SWITCHES.has(name)) {
      known.push(quoted.slice(i, end).join(' '))
    } else {
      unknown.push(name)
    }
    i = end
  }
  return unknown.length > 0 && isGoverned([base, ...known].join(' '), scope, onOtherEngine)
    ? unknown
    : []
}

/** A value without its switch (`bot doc read a.docx`), when that is all that is wrong. Run like this the program finds
 *  no such command, and an employee then tells everybody that this computer does not have it. */
function valueWithoutSwitch(
  command: string,
  scope?: DirectReadScope,
  onOtherEngine = false
): string | null {
  const tokens = parseGovernedTokens(command)
  const quoted = tokens?.map(({ text, wasQuoted }) => (wasQuoted ? `"${text}"` : text)) ?? []
  for (const length of [4, 3]) {
    const rest = tokens?.slice(length) ?? []
    const firstSwitch = rest.findIndex(({ text, wasQuoted }) => !wasQuoted && text.startsWith('--'))
    const stray = firstSwitch === -1 ? rest.length : firstSwitch
    const base = quoted.slice(0, length).join(' ')
    const others = quoted.slice(length + stray)
    // Some commands do take a name by itself; what is wrong with one of those is something else.
    const takesName = isGoverned([base, 'name', ...others].join(' '), scope, onOtherEngine)
    if (stray > 0 && !takesName && isGoverned([base, ...others].join(' '), scope, onOtherEngine)) {
      return base
    }
  }
  return null
}

/** `pelago delegation list` instead of `pelago bot delegation list`: the program would only say it has no such command. */
function noSuchCommandReason(command: string): string | null {
  const tokens = parseGovernedTokens(command)
  if (!tokens || tokens[0]!.wasQuoted || !/^(?:pelago|orca|orca-dev)$/.test(tokens[0]!.text)) {
    return null
  }
  const meant = meantPelagoCommands(tokens.slice(1).map(({ text }) => text))
  if (meant === null) {
    return null
  }
  const hint =
    meant.length > 0
      ? `Did you mean ${meant.map((key) => `\`pelago ${key}\``).join(' or ')}?`
      : 'Run `pelago bot --help` to see what there is.'
  return `Nothing was run. Pelago has no such command. ${hint}`
}

/** How to write a command that nobody has to be asked about; null when that is not what stops it. */
export function botCommandRewriteReason(
  command: string,
  scope?: DirectReadScope,
  options?: { onOtherEngine?: boolean }
): string | null {
  const onOtherEngine = options?.onOtherEngine === true
  if (isGoverned(command, scope, onOtherEngine)) {
    return null
  }
  // Refusing runs nothing, so this holds whatever stands in the JSON.
  const withPlainJson = command.replace(INLINE_JSON_RE, "'{}'")
  if (withPlainJson !== command && isGoverned(withPlainJson, scope, onOtherEngine)) {
    return BOT_COMMAND_JSON_REASON
  }
  if (NON_REWRITABLE_INJECTION_RE.test(command)) {
    return null
  }
  if (isGoverned(withoutUnsafeText(command), scope, onOtherEngine)) {
    return BOT_COMMAND_REWRITE_REASON
  }
  const quoted = withLooseTextsQuoted(command)
  if (quoted !== null && isGoverned(quoted, scope, onOtherEngine)) {
    return BOT_COMMAND_QUOTES_REASON
  }
  const unknown = unknownSwitches(command, scope, onOtherEngine)
  if (unknown.length > 0) {
    return `Nothing was run. This command has no ${unknown.join(', ')}. Leave that out, or run the command with --help to see what it takes.`
  }
  const base = valueWithoutSwitch(command, scope, onOtherEngine)
  return base === null
    ? noSuchCommandReason(command)
    : `Nothing was run. The command exists, but every value needs its switch in front, such as --file <path> or --id <id>. Run \`${base} --help\` to see its switches.`
}

const BOT_COMMAND_QUOTES_REASON =
  'Nothing was run. This command needs no owner approval, but a text in it has spaces and no quotes around it, so only its first word would arrive. Put double quotes around each text, or write the text to a file in your folder and pass it with --...-file or --from, then run it again.'

const BOT_COMMAND_REWRITE_REASON =
  'Nothing was run. This command needs no owner approval, but its text has characters that are not allowed (& | < > ^ ! $ %, backticks, curly quotes, or line breaks). Write the text to a file in your folder and pass it with --...-file or --from, or rewrite the command on one line without those characters, then run it again.'

const OWN_TOOL_COMMAND_RE =
  /(?:^|[;&|]\s*)(?:pelago|orca)(?:\.exe|\.cmd)?\s+bot\s+tools\s+(?:add|host-mcp)\b/i

/** A tool with a kept password belongs to the company: from a shell only the code would be saved, not the password. */
export function companyToolCommandRedirect(command: string, onOtherEngine: boolean): string | null {
  return OWN_TOOL_COMMAND_RE.test(command) && (command.match(PELAGO_KEPT_SECRET_REFS_IN_TEXT)?.length ?? 0) > 0
    ? `Nothing was saved. A code in it stands for a password Pelago keeps, and only ${
        onOtherEngine
          ? '`pelago bot company-tool add --from <draft.json>`'
          : 'the company_tool_add tool (enable the "vault" category first if you do not have it)'
      } can put it in. Use that; the owner confirms the tool once.`
    : null
}

const WORKFLOW_COMMAND_RE =
  /(?:^|[;&|]\s*)(?:pelago|orca)(?:\.exe|\.cmd)?\s+bot\s+pipeline\s+(runs?|status|upsert|create|pause|resume|cancel|confirm|try|discard|tools)\b/i
/** Chats already told of the tool that makes workflows: what it cannot express still goes through the command. */
const toldOfCreateTool = new Set<string>()
const MAX_TOLD_CHATS = 500

/** Making or starting a workflow from a shell would ask the owner about a command they cannot judge, while the
 *  tools for it ask only when the workflow itself needs a yes. */
export function workflowCommandRedirect(command: string, sessionId?: string): string | null {
  const action = WORKFLOW_COMMAND_RE.exec(command.trim())?.[1]?.toLowerCase()
  if (action === undefined) {
    return null
  }
  if (action === 'create' || action === 'tools') {
    return 'Nothing was saved. Use the pipeline_create tool, and pipeline_list with tools_of to see the tools of an employee, not a shell. If you do not have these tools, enable the "pipelines" category first.'
  }
  if (action !== 'upsert' && action !== 'run' && action !== 'runs' && action !== 'status') {
    return 'Nothing was done. Use the pipeline_run tool with its action (pause, resume, cancel, confirm_plan, try_plan, discard_plan), not a shell. If you do not have it, enable the "pipelines" category first.'
  }
  if (action !== 'upsert') {
    return 'Nothing was run. Start a workflow with the pipeline_run tool, and wait for its result with pipeline_run_status and wait_seconds, not from a shell. If you do not have these tools, enable the "pipelines" category first.'
  }
  if (!sessionId || toldOfCreateTool.has(sessionId)) {
    return null
  }
  if (toldOfCreateTool.size >= MAX_TOLD_CHATS) {
    toldOfCreateTool.clear()
  }
  toldOfCreateTool.add(sessionId)
  return 'Nothing was saved. Use the pipeline_create tool instead: it takes employee names and plain text, checks and rounds of rework included, and the owner confirms the plan on a card (enable the "pipelines" category first if you do not have it). Only a workflow with branches, parallel steps or a command needs this file; then run the same command again and the owner is asked.'
}
