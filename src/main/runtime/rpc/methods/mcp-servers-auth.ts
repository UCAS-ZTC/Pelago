// Caller authorization gates and host-list helpers for Host MCP server RPCs (`mcpServers.*`).
import type { McpServer } from '../../../../shared/mcp-servers/mcp-servers'
import { botToolsEpoch } from '../../../bots/bot-tools-revision'
import { mcpHostListFolder } from '../../../mcp-servers/mcp-host-list-folder'
import { McpServersError } from '../../../mcp-servers/mcp-servers-error'
import { sharedMcpProcesses } from '../../../mcp-servers/shared-process/shared-mcp-processes'
import { rpcCallerOperationKey } from '../callers/rpc-caller-identity'
import type { RpcContext } from '../core'
import { getContextBotCliAuth, type BotCliAuthSession } from '../server/bot-cli-auth-tokens'
import {
  assertHostDesktopOwner,
  assertNonBrowserNonPluginCaller,
  assertNonBrowserNonPluginNonBotCaller
} from './bots-caller-gates'

export const HOST_MCP_OWNER_REFUSAL =
  'Only the desktop owner can modify or probe this host’s MCP server list.'
export const HOST_MCP_READ_REFUSAL =
  'Only the owner or local CLI can read this host’s MCP server list.'
export const HOST_MCP_CONNECT_REFUSAL =
  'Only an authorized local session on this host can connect to its MCP servers.'

/** The list's last epoch told to clients: concurrent calls that see the same write tell them once. */
let announcedEpoch: number | null = null

/**
 * Runs `work`. A change (`true`) also tells every other client to re-read the list; `'written'`
 * does only when the list was written since the call began and no other call has told them of that
 * write yet, so work that wrote and then failed still tells them.
 */
export async function onHost<T>(
  context: RpcContext,
  work: () => Promise<T>,
  changes: boolean | 'written' = false
): Promise<T> {
  const folder = mcpHostListFolder()
  const epoch = botToolsEpoch(folder)
  let done = false
  try {
    const result = await work()
    done = true
    return result
  } finally {
    const now = botToolsEpoch(folder)
    const written = now !== epoch && now !== announcedEpoch
    if (changes === 'written' ? written : changes && done) {
      announcedEpoch = now
      context.runtime.notifyMcpServersChanged()
      // A shared server removed, unshared or edited stops now, not on its next request.
      void sharedMcpProcesses.reconcile(folder).catch(() => {})
    }
  }
}

export const changed = (server: McpServer) => ({ server })

/** The asking window or connection, and the request it names, if any: cancelling with one drops
 *  only that request, so trays and Settings in one window don't end each other's checks. */
export function problemsClient(context: RpcContext, requestId?: string): string {
  const client =
    context.connectionId ??
    (context.caller ? rpcCallerOperationKey(context.caller) : 'unidentified')
  return requestId ? `${client}\0${requestId}` : client
}

/** Enforces host-aware desktop owner access (local desktop, or authenticated paired desktop on headless `orcad`). */
export function assertHostMcpOwner(context: RpcContext): void {
  assertHostDesktopOwner(context, HOST_MCP_OWNER_REFUSAL)
}

/** Rejects browser-paired, plugin, bot-cli, paired-agent, and missing callers on Host MCP read RPCs. */
export function assertHostMcpReadCaller(context: RpcContext): void {
  assertNonBrowserNonPluginNonBotCaller(context, HOST_MCP_READ_REFUSAL)
}

/**
 * Fail-closed gate for `mcpServers.connect` evaluated before touching `context.runtime`.
 * Rejects paired/remote callers, browser-paired clients, plugins, missing callers, and `shared-tool-process`.
 */
export function assertHostMcpConnectCaller(context: RpcContext): BotCliAuthSession | null {
  if (context.pairedDeviceId !== undefined || context.caller?.kind === 'paired-device') {
    throw new McpServersError(
      'mcp_server_not_for_caller',
      'Only agents on this host connect to its MCP servers.'
    )
  }
  assertNonBrowserNonPluginCaller(context, HOST_MCP_CONNECT_REFUSAL)
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth?.kind === 'shared-tool-process') {
    throw new McpServersError(
      'mcp_server_not_for_caller',
      'Shared tool processes cannot connect to this host’s MCP servers.'
    )
  }
  return botCliAuth
}
