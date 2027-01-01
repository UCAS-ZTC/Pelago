// Formats Pelago Direct MCP server handle status for the agent session UI.
import type {
  AgentSessionMcpResult,
  AgentSessionMcpServer
} from '../../shared/agent-session/options/protocol/agent-session-mcp'
import { ORCA_MCP_SOURCE } from '../../shared/agent-session/view/agent-session-mcp-server-presentation'
import type { PelagoDirectMcpServerHandle } from './pelago-direct-mcp-client'
import type { PelagoDirectMcpLaunchSnapshot } from './pelago-direct-mcp-registry'

export function buildDirectMcpStatusResult(input: {
  snapshot: PelagoDirectMcpLaunchSnapshot
  handles: ReadonlyMap<string, PelagoDirectMcpServerHandle>
  lastFailedErrors: ReadonlyMap<string, string>
  /** Still on their way. */
  starting?: readonly string[]
}): AgentSessionMcpResult {
  const servers: AgentSessionMcpServer[] = []
  for (const server of input.snapshot.servers) {
    const src = input.snapshot.serverSources?.get(server.name) ?? 'host'
    const sourceLabel = src === 'bot' ? 'bot' : ORCA_MCP_SOURCE
    const handle = input.handles.get(server.name)
    if (handle && handle.isAlive()) {
      servers.push({
        name: server.name,
        status: 'connected',
        source: sourceLabel,
        toolCount: handle.tools.length,
        error: null,
        canSignIn: false,
        canReconnect: true,
        canToggle: false
      })
      continue
    }
    const err = input.lastFailedErrors.get(server.name) ?? null
    servers.push({
      name: server.name,
      status: input.starting?.includes(server.name) ? 'pending' : err ? 'failed' : 'not-started',
      source: sourceLabel,
      toolCount: null,
      error: err,
      canSignIn: false,
      canReconnect: true,
      canToggle: false
    })
  }
  return { status: 'ok', servers }
}
