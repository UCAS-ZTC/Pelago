// The name of a tool server as people read it. Apart from the settings page's other words, so that a chat's lines can
// use it without loading them.
import { botToolTitle } from '../../../shared/bots/bot-tool-labels'
import { MCP_SERVER_CATALOG } from '../../../shared/mcp-servers/mcp-server-catalog'

/** linear → Linear (the catalog's own name), my-tool → My tool. */
export function mcpServerTitle(name: string): string {
  return MCP_SERVER_CATALOG.find((entry) => entry.id === name)?.name ?? botToolTitle(name)
}
