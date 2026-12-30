// Synthesizes fallback MCP tool metadata when an external engine invokes a tool not in Pelago's registry.
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import type { EmployeeAction } from './employee-action'

/** Names that take something away: such a tool is asked about each time. */
const DESTRUCTIVE_TOOL_RE =
  /(?:^|[_.\-\s])(?:delete|remove|drop|purge|wipe|destroy|erase|cancel|revoke|truncate)/i

export function mcpMetaForEmployeeTool(
  action: Extract<EmployeeAction, { kind: 'tool' }>,
  scope: { engine: string; generation: string }
): PelagoDirectMcpToolMeta {
  const name = `mcp__${action.server}__${action.tool}`
  if (action.installed) {
    return { ...action.installed, qualifiedName: name }
  }
  return {
    qualifiedName: name,
    serverName: action.server,
    serverDigest: `${scope.engine}:${scope.generation}`,
    rawToolName: action.tool,
    displayToolName: action.tool.slice(0, 120),
    description: '',
    readOnlyHint: false,
    destructiveHint: DESTRUCTIVE_TOOL_RE.test(action.tool),
    irTool: { name, description: '', inputSchema: { type: 'object' } }
  }
}
