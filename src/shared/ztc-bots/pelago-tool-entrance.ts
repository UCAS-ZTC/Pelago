// The one entrance for Pelago's own tools: an employee on Antigravity or Codex sees them as real tools of one MCP
// server instead of commands. The tools that have moved there so far, and the server's name.
import { SHARED_TOOL_CARDS, type SharedCardToolName } from '../pelago-tools'

/** The server's name in the employee's tool list. A user's own server of that name wins; the entrance then stays away. */
export const TOOL_ENTRANCE_SERVER = 'pelago'

/** The engines that get it. Pelago Direct has the tools built in. */
export const TOOL_ENTRANCE_ENGINES: ReadonlySet<string> = new Set(['antigravity', 'codex'])

/** Every tool that has its card. Giving a tool its card is what moves it here. */
export const TOOL_ENTRANCE_TOOLS = SHARED_TOOL_CARDS.map((card) => card.name)

export type ToolEntranceTool = SharedCardToolName

export const isToolEntranceTool = (name: unknown): name is ToolEntranceTool =>
  TOOL_ENTRANCE_TOOLS.some((tool) => tool === name)
