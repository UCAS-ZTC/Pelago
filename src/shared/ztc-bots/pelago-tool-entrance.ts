// The one entrance for Pelago's own tools: an employee on Antigravity or Codex sees them as real tools of one MCP
// server instead of commands. The tools that have moved there so far, and the server's name.
import type { PelagoEmployeeTool } from './pelago-employee-tool-contract'

/** The server's name in the employee's tool list. A user's own server of that name wins; the entrance then stays away. */
export const TOOL_ENTRANCE_SERVER = 'pelago'

/** The engines that get it. Pelago Direct has the tools built in. */
export const TOOL_ENTRANCE_ENGINES: ReadonlySet<string> = new Set(['antigravity', 'codex'])

export const TOOL_ENTRANCE_TOOLS = [
  'web_search',
  'create_document',
  'server_run',
  'delegation_dispatch',
  'vault_http_request'
] as const satisfies readonly (PelagoEmployeeTool | 'delegation_dispatch')[]

export type ToolEntranceTool = (typeof TOOL_ENTRANCE_TOOLS)[number]

export const isToolEntranceTool = (name: unknown): name is ToolEntranceTool =>
  TOOL_ENTRANCE_TOOLS.some((tool) => tool === name)
