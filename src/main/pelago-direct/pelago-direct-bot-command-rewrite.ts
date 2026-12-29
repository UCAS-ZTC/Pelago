// A `pelago bot ...` command an employee may run freely, refused only for how its text is written. The owner
// cannot judge that, so the model is told how to write it. The command is never run in its repaired form.
import { isSafeSingleGovernedBotCommand } from './pelago-direct-bot-report-command'
import { isGovernedBotCommand } from './pelago-direct-bot-text-file'
import { PELAGO_KEPT_SECRET_REFS_IN_TEXT } from '../../shared/ztc-bots/pelago-company-tool'
import { isEmployeeToolCommand } from './pelago-direct-engine-commands'
import type { DirectReadScope } from './pelago-direct-plain-read'

const isGoverned = (command: string, scope?: DirectReadScope): boolean =>
  scope
    ? isGovernedBotCommand(command, scope)
    : isSafeSingleGovernedBotCommand(command) || isEmployeeToolCommand(command)

const NON_REWRITABLE_INJECTION_RE = /\$\(|\$\{|\x60|\\["']/

function withoutUnsafeText(command: string): string {
  return command
    .replace(/\\{2,}/g, '/')
    .replace(/[\r\n\t\u00a0]+/g, ' ')
    .replace(/[&|<>^!$%\u2018-\u201f\u2032\u2033]/g, '')
}

export function isRewritableBotCommand(command: string, scope?: DirectReadScope): boolean {
  return (
    !NON_REWRITABLE_INJECTION_RE.test(command) &&
    !isGoverned(command, scope) &&
    isGoverned(withoutUnsafeText(command), scope)
  )
}

export const BOT_COMMAND_REWRITE_REASON =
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
