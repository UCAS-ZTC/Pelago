// The one entrance for Pelago's own tools: an employee on Antigravity or Codex sees them as real tools of one MCP
// server instead of commands. The tools that have moved there so far, the few that always stand in its list, and the
// server's name.
import { SHARED_TOOL_CARDS, type SharedCardToolName } from '../pelago-tools'

/** The server's name in the employee's tool list. A user's own server of that name wins; the entrance then stays away. */
export const TOOL_ENTRANCE_SERVER = 'pelago'

/** The engines that get it. Pelago Direct has the tools built in. */
export const TOOL_ENTRANCE_ENGINES: ReadonlySet<string> = new Set(['antigravity', 'codex'])

/** Every tool that has its card. Giving a tool its card is what moves it here. */
export const TOOL_ENTRANCE_TOOLS = SHARED_TOOL_CARDS.map((card) => card.name)

export type ToolEntranceTool = SharedCardToolName

/** Words in, the fitting tools out, each with all it takes. */
export const FIND_TOOLS = 'find_tools'
/** Calls any tool by its name. Codex keeps the list it read at its start and Antigravity gets no word of a change over
 *  plain HTTP, so a tool that is found cannot join the list; this one way works on both. */
export const USE_TOOL = 'use_tool'

/** What everybody calls in most jobs. Counted in the test company, 2027-01-01: chats of Antigravity and Codex that
 *  called the tool, with or without a command. */
const CORE_FOR_ALL = [
  'read_file', // 41 on Codex, and 173 typed `bot doc read`: neither engine reads Word, Excel or PDF by itself
  'server_run', // 54: there is no other way to a server
  'create_document', // 28: the most frequent file to hand in
  'shared_memory_read', // 18: what the company knows already
  'teammate_reply' // 13: a colleague waits for it
] as const satisfies readonly ToolEntranceTool[]

/** For whoever hands out no work. */
const CORE_FOR_MEMBERS = [
  'vault_list_credentials', // 47: which services and servers there are; managers find it
  'web_search', // 17, and 21 more on Pelago Direct
  'web_fetch' // 15: reads what the search found
] as const satisfies readonly ToolEntranceTool[]

/** For whoever hands out work, also counting Pelago Direct: 36, 34 and 43 chats. `approval_decide`
 *  (12) is named, with all it takes, by the message that needs it. */
const CORE_FOR_MANAGERS = [
  'delegation_dispatch',
  'delegation_action',
  'delegation_list'
] as const satisfies readonly ToolEntranceTool[]

/** How work ends: a task is reported, and what is missing is asked; a scheduled run has nobody to report to or to ask. */
const CORE_FOR_TASKS = [
  'delegation_report', // 363
  'delegation_ask', // 21: a missing answer otherwise becomes a guess
  'delegation_progress' // 25
] as const satisfies readonly ToolEntranceTool[]
const CORE_FOR_RUNS = ['run_result'] as const satisfies readonly ToolEntranceTool[] // 22

const ALWAYS: ReadonlySet<string> = new Set(CORE_FOR_ALL)
const MEMBERS: ReadonlySet<string> = new Set(CORE_FOR_MEMBERS)
const MANAGERS: ReadonlySet<string> = new Set(CORE_FOR_MANAGERS)
const TASKS: ReadonlySet<string> = new Set(CORE_FOR_TASKS)
const RUNS: ReadonlySet<string> = new Set(CORE_FOR_RUNS)

/** The tools of `mine` that stand in the list from the start; the others are found and called through the two above. */
export function coreEntranceTools<T extends { readonly name: string }>(mine: readonly T[]): T[] {
  const ofRole = mine.some(({ name }) => name === 'delegation_dispatch') ? MANAGERS : MEMBERS
  const ofWork = mine.some(({ name }) => name === 'run_result') ? RUNS : TASKS
  return mine.filter(({ name }) => ALWAYS.has(name) || ofRole.has(name) || ofWork.has(name))
}

export const isToolEntranceTool = (name: unknown): name is ToolEntranceTool =>
  TOOL_ENTRANCE_TOOLS.some((tool) => tool === name)

/** Codex writes `mcp__pelago__web_fetch` for a tool it knows. */
const SERVER_PREFIX = /^(?:mcp__)?pelago(?:__|[/.])/

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function fieldsOf(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') {
    return isFields(value) ? value : null
  }
  try {
    const read: unknown = JSON.parse(value)
    return isFields(read) ? read : null
  } catch {
    return null
  }
}

/** The tool a call really asks for, and with what. Models also write the arguments as JSON text, or beside the name. */
export function unwrapToolUse(
  name: string,
  args: Record<string, unknown>
): { name: string; args: Record<string, unknown> } | null {
  if (name !== USE_TOOL) {
    return { name, args }
  }
  const { name: asked, arguments: given, ...beside } = args
  const inner = given === undefined || given === null || given === '' ? beside : fieldsOf(given)
  const tool = typeof asked === 'string' ? asked.trim().replace(SERVER_PREFIX, '') : ''
  return tool && inner ? { name: tool, args: inner } : null
}

/** What a call on that server is, as the chat shows it: like the same tool of Pelago Direct, not as a tool server's,
 *  and never as `use_tool`. */
export function toolEntranceCallOf(
  server: unknown,
  tool: unknown,
  args: unknown
): { tool: ToolEntranceTool | typeof FIND_TOOLS; args: unknown } | null {
  if (server !== TOOL_ENTRANCE_SERVER || typeof tool !== 'string') {
    return null
  }
  if (tool !== USE_TOOL) {
    return isToolEntranceTool(tool) || tool === FIND_TOOLS ? { tool, args } : null
  }
  const use = unwrapToolUse(tool, fieldsOf(args) ?? {})
  return use && (isToolEntranceTool(use.name) || use.name === FIND_TOOLS)
    ? { tool: use.name, args: use.args }
    : null
}
