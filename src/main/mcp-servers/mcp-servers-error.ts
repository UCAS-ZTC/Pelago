import type { McpServerTypedFailureCode } from '../../shared/mcp-servers/mcp-servers'

/** An mcpServers.* refusal; the RPC answer carries `code` so a client can tell them apart. */
export class McpServersError extends Error {
  constructor(
    readonly code: McpServerTypedFailureCode,
    message: string
  ) {
    super(message)
    this.name = 'McpServersError'
  }
}

export const serverGone = (): McpServersError =>
  new McpServersError('mcp_server_gone', 'This server is no longer on this host.')
export const nameTaken = (name: string): McpServersError =>
  new McpServersError('mcp_server_name_taken', `This host already has a server named ${name}.`)
