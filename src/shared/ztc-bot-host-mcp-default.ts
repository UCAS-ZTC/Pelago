/**
 * ZTC: bots inherit the host's Settings -> MCP Servers (and shared OAuth credentials) by default
 * unless explicitly disabled (`hostMcpServers: false`).
 */
export function ztcBotHostMcpEnabled(hostMcpServers: boolean | undefined): boolean {
  return hostMcpServers !== false
}
