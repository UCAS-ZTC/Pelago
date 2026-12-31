// Translates real tool calls & diffs from Pelago Direct, Antigravity (ACP), and Codex into trilingual human phrases.
import { basename } from 'node:path'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { innerCodexCommand } from '../../codex/structured/prompts/codex-employee-action-reader'
import type { JournalLatestToolActivity } from '../../native-chat/agent-session-journal/journal-domain-latest-tool-activity'
import { parseGovernedTokens } from '../../pelago-direct/pelago-direct-command-tokenizer'
import { TOOL_CARD_BY_NAME, type PelagoToolDelegationActivitySpec } from '../../pelago-tools'
import { fillOverviewCopy } from './pelago-company-overview-copy'
import {
  DELEGATION_PROGRESS_COPY,
  type DelegationProgressCopy
} from './pelago-delegation-progress-copy'

const FILE_WRITE_TOOLS = new Set([
  'write_file', 'edit_file', 'delete_file', 'undo_file_change', 'apply_patch',
  'write', 'edit', 'multiedit', 'notebookedit', 'str_replace', 'str_replace_editor',
  'write_to_file', 'replace_file_content', 'multi_replace_file_content', 'diff'
])
const FILE_READ_TOOLS = new Set(['read_file', 'read', 'view_file', 'resolve_reference'])
const FILE_SEARCH_TOOLS = new Set(['grep', 'grep_search', 'glob', 'find_by_name', 'search'])
const FILE_LIST_TOOLS = new Set(['list_files', 'list_dir', 'list'])
const SHELL_TOOLS = new Set([
  'run_shell', 'run_batch_script', 'bash', 'shell', 'execute', 'run_command',
  'run_commands', 'run_shell_command', 'shell_command', 'exec_command', 'powershell', 'terminal'
])
const WEB_SEARCH_TOOLS = new Set(['search_web'])
const WEB_READ_TOOLS = new Set(['web_fetch', 'read_url_content', 'fetch'])
const BROWSER_TOOLS = new Set([
  'browser_open', 'browser_snapshot', 'browser_click', 'browser_type',
  'browser_scroll', 'browser_screenshot', 'open_page'
])
const HELPER_TOOLS = new Set([
  'spawn_agent', 'send_input', 'followup_task', 'wait_agent', 'spawn_subagent', 'task', 'agent'
])
const PATH_KEYS = [
  'path', 'file_path', 'filePath', 'target_file', 'filename', 'file',
  'TargetFile', 'AbsolutePath', 'Path', 'DirectoryPath', 'SearchPath', 'notebook_path'
] as const
const COMMAND_KEYS = ['command', 'CommandLine', 'command_line', 'commandLine', 'cmd'] as const

function safeBasename(raw: string): string | null {
  const base = basename(raw.trim().replaceAll('\\', '/'))
  return base && base !== '.' && base !== '..' ? base.slice(0, 64) : null
}

function extractPathBasename(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null
  }
  const obj = input as Record<string, unknown>
  for (const key of PATH_KEYS) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) {
      const base = safeBasename(val)
      if (base) {
        return base
      }
    }
  }
  // Codex `apply_patch` stores file paths inside `input.changes[0].path`.
  if (Array.isArray(obj.changes) && obj.changes.length > 0) {
    const first = obj.changes[0]
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      const p = (first as Record<string, unknown>).path
      if (typeof p === 'string' && p.trim()) {
        return safeBasename(p)
      }
    }
  }
  return null
}

function extractShellCommand(input: unknown): string | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return null
  }
  const obj = input as Record<string, unknown>
  for (const key of COMMAND_KEYS) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) {
      return val.trim()
    }
  }
  return null
}

function extractFlagValue(
  tokens: readonly { text: string }[],
  flagNames: readonly string[]
): string | null {
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!.text
    for (const flag of flagNames) {
      if (tok === flag && i + 1 < tokens.length) {
        return tokens[i + 1]!.text
      }
      if (tok.startsWith(`${flag}=`)) {
        return tok.slice(flag.length + 1)
      }
    }
  }
  return null
}

function describePelagoCliCommand(rawCommand: string, copy: DelegationProgressCopy): string | null {
  const tokens = parseGovernedTokens(innerCodexCommand(rawCommand).trim())
  if (!tokens || tokens.length < 3) {
    return null
  }
  const bin = tokens[0]!.text.toLowerCase()
  if (bin !== 'pelago' && bin !== 'orca' && bin !== 'orca-dev') {
    return null
  }
  const group = tokens[1]!.text.toLowerCase()
  const sub = tokens[2]!.text.toLowerCase()
  const act = tokens[3]?.text.toLowerCase() ?? ''
  const fileVal = extractFlagValue(tokens, ['--file', '--out'])
  const file = fileVal ? safeBasename(fileVal) : null

  if (group === 'orchestration') {
    return sub === 'worker-start' ? copy.toolHelper : copy.toolDispatch
  }
  if (group !== 'bot') {
    return null
  }
  if (sub === 'dispatch') { return copy.toolDispatch }
  if (sub === 'report') { return copy.toolReport }
  if (sub === 'overview') { return copy.toolOverview }
  if (sub === 'delegation') {
    if (act === 'ask') { return copy.toolAsk }
    if (act === 'answer') { return copy.toolAnswer }
    if (act === 'list' || act === 'show') { return copy.toolCheckProgress }
    return copy.toolDispatch
  }
  if (sub === 'doc') {
    if (act === 'write') {
      return file ? fillOverviewCopy(copy.toolDocWriteFile, { file }) : copy.toolDocWrite
    }
    if (act === 'edit' || act === 'undo') {
      return file ? fillOverviewCopy(copy.toolDocEditFile, { file }) : copy.toolDocEdit
    }
    return file ? fillOverviewCopy(copy.toolDocReadFile, { file }) : copy.toolDocRead
  }
  if (sub === 'web') { return act === 'search' ? copy.toolWebSearch : copy.toolWebRead }
  if (sub === 'browser') { return copy.toolBrowser }
  if (sub === 'artifact') { return copy.toolVerifyFacts }
  if (sub === 'card') { return copy.toolCard }
  if (sub === 'pipeline') { return copy.toolWorkflow }
  if (sub === 'email') { return copy.toolEmail }
  if (sub === 'im') { return copy.toolSendFile }
  if (sub === 'server') { return copy.toolServer }
  if (sub === 'shared-memory' || sub === 'memory-write' || sub === 'dept') {
    return copy.toolNotes
  }
  return null
}

export const HANDWRITTEN_DIRECT_DELEGATION_ACTIVITY: Readonly<
  Record<string, PelagoToolDelegationActivitySpec>
> = {
  edit_document: { kind: 'with_file', copyKey: 'toolDocEdit', fileCopyKey: 'toolDocEditFile' },
  create_spreadsheet: { kind: 'simple', copyKey: 'toolSpreadsheet' },
  edit_spreadsheet: { kind: 'simple', copyKey: 'toolSpreadsheet' },
  generate_presentation: { kind: 'simple', copyKey: 'toolSlides' },
  edit_presentation: { kind: 'simple', copyKey: 'toolSlides' },
  verify_presentation: { kind: 'simple', copyKey: 'toolSlides' },
  delegation_action: { kind: 'simple', copyKey: 'toolDispatch' },
  delegation_report: { kind: 'simple', copyKey: 'toolReport' },
  delegation_ask: { kind: 'simple', copyKey: 'toolAsk' },
  delegation_answer: { kind: 'simple', copyKey: 'toolAnswer' },
  delegation_list: { kind: 'simple', copyKey: 'toolCheckProgress' },
  company_overview: { kind: 'simple', copyKey: 'toolOverview' },
  extract_grounded: { kind: 'simple', copyKey: 'toolVerifyFacts' },
  artifact_inspect: { kind: 'simple', copyKey: 'toolVerifyFacts' },
  dashboard_card_upsert: { kind: 'simple', copyKey: 'toolCard' },
  pipeline_list: { kind: 'simple', copyKey: 'toolWorkflow' },
  pipeline_create: { kind: 'simple', copyKey: 'toolWorkflow' },
  pipeline_run: { kind: 'simple', copyKey: 'toolWorkflow' },
  pipeline_run_status: { kind: 'simple', copyKey: 'toolWorkflow' },
  draft_email: { kind: 'simple', copyKey: 'toolEmail' },
  im_send_file: { kind: 'simple', copyKey: 'toolSendFile' },
  server_copy: { kind: 'simple', copyKey: 'toolServer' },
  shared_memory_read: { kind: 'simple', copyKey: 'toolNotes' },
  shared_memory_write: { kind: 'simple', copyKey: 'toolNotes' }
}

function applyDelegationActivitySpec(
  spec: PelagoToolDelegationActivitySpec,
  file: string | null,
  copy: DelegationProgressCopy
): string {
  if (spec.kind === 'with_file') {
    return file ? fillOverviewCopy(copy[spec.fileCopyKey], { file }) : copy[spec.copyKey]
  }
  return copy[spec.copyKey]
}

function describePelagoDirectTool(
  lower: string,
  file: string | null,
  copy: DelegationProgressCopy
): string | null {
  const card = TOOL_CARD_BY_NAME.get(lower)
  if (card) {
    return card.delegationActivity
      ? applyDelegationActivitySpec(card.delegationActivity, file, copy)
      : null
  }
  const spec = Object.hasOwn(HANDWRITTEN_DIRECT_DELEGATION_ACTIVITY, lower)
    ? HANDWRITTEN_DIRECT_DELEGATION_ACTIVITY[lower]
    : undefined
  return spec ? applyDelegationActivitySpec(spec, file, copy) : null
}

/** Formats a journal tool-call or diff snapshot into a localized plain-language activity sentence. */
export function describeJournalToolActivity(
  activity: JournalLatestToolActivity,
  locale: PelagoDigestLocale
): string | null {
  const copy = DELEGATION_PROGRESS_COPY[locale]
  if (activity.kind === 'diff') {
    const file = safeBasename(activity.path)
    return file ? fillOverviewCopy(copy.toolWriteFile, { file }) : copy.toolWriteGeneric
  }

  const rawName = activity.name.trim()
  if (!rawName) {
    return null
  }
  const lower = rawName.toLowerCase()
  const file = extractPathBasename(activity.input)

  // Antigravity MCP calls arrive with name === 'execute' and input.{ServerName, ToolName}.
  if (lower === 'execute' && activity.input && typeof activity.input === 'object' && !Array.isArray(activity.input)) {
    const obj = activity.input as Record<string, unknown>
    if (typeof obj.ToolName === 'string' && obj.ToolName.trim()) {
      return fillOverviewCopy(copy.toolNamed, { tool: obj.ToolName.trim().slice(0, 48) })
    }
  }

  if (SHELL_TOOLS.has(lower)) {
    const cmd = extractShellCommand(activity.input)
    if (cmd) {
      const cliPhrase = describePelagoCliCommand(cmd, copy)
      if (cliPhrase) {
        return cliPhrase
      }
    }
    return copy.toolShell
  }

  const directPhrase = describePelagoDirectTool(lower, file, copy)
  if (directPhrase) { return directPhrase }
  if (FILE_WRITE_TOOLS.has(lower)) {
    return file ? fillOverviewCopy(copy.toolWriteFile, { file }) : copy.toolWriteGeneric
  }
  if (FILE_READ_TOOLS.has(lower)) {
    return file ? fillOverviewCopy(copy.toolReadFile, { file }) : copy.toolReadGeneric
  }
  if (FILE_SEARCH_TOOLS.has(lower)) { return copy.toolSearchFiles }
  if (FILE_LIST_TOOLS.has(lower)) { return copy.toolListFiles }
  if (WEB_SEARCH_TOOLS.has(lower)) { return copy.toolWebSearch }
  if (WEB_READ_TOOLS.has(lower)) { return copy.toolWebRead }
  if (BROWSER_TOOLS.has(lower)) { return copy.toolBrowser }
  if (HELPER_TOOLS.has(lower)) { return copy.toolHelper }
  if (lower.startsWith('mcp__') || lower.includes('/')) {
    const shortName = rawName.split(/__|\/+/u).pop()?.trim() || rawName
    return fillOverviewCopy(copy.toolNamed, { tool: shortName.slice(0, 48) })
  }
  return fillOverviewCopy(copy.toolNamed, { tool: rawName.slice(0, 48) })
}
