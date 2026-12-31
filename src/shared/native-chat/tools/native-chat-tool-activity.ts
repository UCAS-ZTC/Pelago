// Shared tool activity/copy for direct English mobile rows and desktop i18n fallbacks.

import { cardActivityNameEntries, mergeOrderedRecord } from '../../pelago-tools'
import { createToolInputDisplay } from './native-chat-tool-summary'
import { isToolCallBlock, type NativeChatBlock } from '../native-chat-types'

type NativeChatToolCallBlock = Extract<NativeChatBlock, { type: 'tool-call' }>

export const NATIVE_CHAT_TOOL_ACTIVITY_COPY = {
  runningPreview: 'Running {{preview}}',
  runningCommand: 'Running command',
  runningNamedPreview: 'Running {{toolName}} {{preview}}',
  runningNamed: 'Running {{toolName}}',
  /** A run holding only results, whose calls were folded elsewhere. */
  result: 'Result',
  countOne: '1 tool call',
  countN: '{{value0}} tool calls',
  moreCalls: '+{{value0}} more',
  /** Count-neutral failure mark for settled collapsed headers; individual rows retain detail. */
  failedCount: '{{value0}} failed',
  /** Spoken form of the same mark — `1 failed` alone does not say failed what. */
  failedCallsLabel: 'Failed tool calls: {{value0}}',
  /** Calls a stop cut short, counted apart from failures in the same quiet mark. */
  interruptedCount: '{{value0}} interrupted',
  interruptedCallsLabel: 'Interrupted tool calls: {{value0}}'
} as const

/** Shell-command rows use terminal activity wording/glyphs rather than named-tool presentation. */
export const COMMAND_TOOL_NAMES: ReadonlySet<string> = new Set([
  'bash',
  'shell',
  'powershell',
  'terminal',
  'execute',
  'run_command',
  'run_commands',
  'run_shell_command',
  'shell_command',
  'exec_command',
  'run_terminal_cmd',
  'run_terminal_command'
])

export function isCommandToolName(name: string): boolean {
  return COMMAND_TOOL_NAMES.has(name.trim().toLowerCase())
}

export type NativeChatActiveToolDescriptor = {
  key: 'runningPreview' | 'runningCommand' | 'runningNamedPreview' | 'runningNamed'
  toolName: string
  preview: string
  isCommand: boolean
}

/** Which copy key and arguments the active-tool row renders for a running call. */
export function describeActiveToolCall(
  call: NativeChatToolCallBlock
): NativeChatActiveToolDescriptor {
  const preview = createToolInputDisplay(call.input).label
  const isCommand = isCommandToolName(call.name)
  const key = isCommand
    ? preview
      ? 'runningPreview'
      : 'runningCommand'
    : preview
      ? 'runningNamedPreview'
      : 'runningNamed'
  return { key, toolName: call.name, preview, isCommand }
}

/** Resolve the active-tool label in English. For platforms without i18n (mobile). */
export function formatActiveToolLabel(descriptor: NativeChatActiveToolDescriptor): string {
  return NATIVE_CHAT_TOOL_ACTIVITY_COPY[descriptor.key]
    .replaceAll('{{preview}}', descriptor.preview)
    .replaceAll('{{toolName}}', descriptor.toolName)
}

export const HANDWRITTEN_FRIENDLY_BUILTIN_TOOL_NAMES: Readonly<Record<string, string>> = {
  im_send_file: 'IM File Send',
  vault_list_credentials: 'Credential Archive',
  company_tool_add: 'Company Tool',
  company_overview: 'Company Overview',
  server_copy: 'Server File',
  workspace_list: 'Workspaces',
  code_task_start: 'Isolated Code Task',
  code_branch_inspect: 'Branch Diff',
  artifact_inspect: 'Verified Evidence',
  delegation_report: 'Delegation Report',
  delegation_ask: 'Ask Question',
  delegation_answer: 'Answer Question',
  delegation_progress: 'Update Progress',
  run_result: 'Run Result',
  automation_create: 'Create Scheduled Task',
  automation_edit: 'Edit Scheduled Task',
  automation_trial_accept: 'Enable Trialed Task',
  run_history: 'Run History',
  automation_emergency_stop: 'Emergency Stop',
  delegation_action: 'Delegation Review',
  delegation_list: 'Delegations',
  approval_decide: 'Approval',
  a2a_list_peers: 'Cross-Team A2A Peers',
  a2a_delegate: 'Cross-Team A2A Delegate'
}

const FRIENDLY_BUILTIN_TOOL_NAMES: Readonly<Record<string, string>> = mergeOrderedRecord({
  tableName: 'FRIENDLY_BUILTIN_TOOL_NAMES',
  generated: cardActivityNameEntries(),
  handwritten: Object.entries(HANDWRITTEN_FRIENDLY_BUILTIN_TOOL_NAMES),
  insertBefore: {
    vault_http_request: 'vault_list_credentials',
    server_run: 'server_copy',
    web_search: 'workspace_list',
    web_fetch: 'workspace_list',
    delegation_dispatch: 'delegation_report'
  }
})

/** Tense-free command/tool arguments; surrounding activity text carries state so this never claims a just-finished call still runs.
 *  `ownToolWords` gives Pelago's own tools their name in the reader's language. */
export function describeLatestToolCall(
  call: NativeChatToolCallBlock,
  ownToolWords?: (toolName: string) => string | null
): string {
  const { toolName, preview, isCommand } = describeActiveToolCall(call)
  if (isCommand) {
    return preview || toolName
  }
  const normalizedName = toolName.trim().toLowerCase()
  const friendlyName = Object.hasOwn(FRIENDLY_BUILTIN_TOOL_NAMES, normalizedName)
    ? FRIENDLY_BUILTIN_TOOL_NAMES[normalizedName]
    : undefined
  const own = ownToolWords?.(toolName) ?? friendlyName
  // A name people can read says enough; the raw arguments stay in the opened row.
  const words = own && preview.startsWith('{') ? '' : preview
  return words ? `${own ?? toolName} ${words}` : (own ?? toolName)
}

/** Newest active call; lifecycle-less blocks count only during a known working turn so restored orphan calls cannot spin forever. */
export function selectActiveToolCall(
  blocks: readonly NativeChatBlock[],
  { activeTurnIsWorking }: { activeTurnIsWorking?: boolean }
): NativeChatToolCallBlock | null {
  if (activeTurnIsWorking === false) {
    return null
  }
  const calls = blocks.filter(isToolCallBlock)
  for (let index = calls.length - 1; index >= 0; index--) {
    const call = calls[index]
    if (
      call &&
      (call.state === 'running' || (call.state == null && activeTurnIsWorking === true))
    ) {
      return call
    }
  }
  return null
}

/** Fallback summary when no per-tool summary is available. */
export function formatToolCallCount(callCount: number): string {
  return callCount === 1
    ? NATIVE_CHAT_TOOL_ACTIVITY_COPY.countOne
    : NATIVE_CHAT_TOOL_ACTIVITY_COPY.countN.replaceAll('{{value0}}', String(callCount))
}
