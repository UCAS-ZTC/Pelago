// What `orca mcp connect` bridges an agent to, decided on the host for the session that started it.
// Only this host's own agents ask (the bridge always runs beside them), and never a Look around or a
// bot that hasn't opted in to the host list: those sessions get no host servers at launch either.
import { isAbsolute } from 'node:path'
import {
  normalizeMcpAgentId,
  type McpServerConnection
} from '../../shared/mcp-servers/mcp-servers'
import { hasVaultRefToken } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import { hasToolServerVaultRefs } from '../../shared/ztc-bots/pelago-tool-server-refs'
import { ztcIsHostMcpDisabledForBot } from '../../shared/ztc-bots/ztc-bot-shared-defaults'
import { botToolRelay, relayToolUrl, type BotToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { relayProcessUrl } from '../bots/tool-relay/bot-tool-relay-grants'
import { getActiveBotCliAuth } from '../runtime/rpc/server/bot-cli-auth-tokens'
import { MCP_CONFIG_AGENTS } from './agent-configs/agent-mcp-config-locations'
import { readAgentProjectMcpServerNames } from './agent-configs/agent-mcp-config-read'
import { mcpHostListFolder } from './mcp-host-list-folder'
import { mcpServerForLaunch } from './mcp-host-list-launch'
import {
  notForCaller,
  resolveMcpCallerTarget,
  type McpConnectCaller,
  type McpConnectCallerRuntime
} from './mcp-server-connection-caller'
import { sharedMcpProcessServer } from './mcp-shared-process-servers'

export type { McpConnectCaller }

/** Every server name the agent's own project files in `cwd` define (`.cursor/mcp.json`, `.mcp.json`, etc.). */
async function projectNamesIn(agent: string, cwd: string): Promise<Set<string>> {
  const normalized = normalizeMcpAgentId(agent)
  const configAgent = MCP_CONFIG_AGENTS.find((known) => known === normalized)
  if (!configAgent || !isAbsolute(cwd)) {
    return new Set()
  }
  return readAgentProjectMcpServerNames(configAgent, cwd)
}

function callerTarget(runtime: McpConnectCallerRuntime, caller: McpConnectCaller) {
  const botCliAuth = caller.botCliAuth !== undefined ? caller.botCliAuth : getActiveBotCliAuth()
  if (botCliAuth?.kind === 'shared-tool-process') {
    throw notForCaller('Shared tool processes cannot connect to this host’s MCP servers.')
  }
  return resolveMcpCallerTarget(runtime, caller, botCliAuth)
}

export async function mcpServerConnection(
  runtime: McpConnectCallerRuntime,
  caller: McpConnectCaller,
  deps: {
    relay?: Pick<BotToolRelay, 'grant'> & Partial<Pick<BotToolRelay, 'hostRevocationGeneration'>>
    folder?: string
  } = {}
): Promise<McpServerConnection> {
  const { workspace, relayOwner, disabledHostMcpIds, isBotCliSession } = callerTarget(
    runtime,
    caller
  )
  const relay = deps.relay ?? botToolRelay
  const hostGen = relay.hostRevocationGeneration?.(relayOwner)
  const folder = deps.folder ?? mcpHostListFolder()
  const server = await mcpServerForLaunch(caller.id, caller.agent, workspace, folder)
  if (
    !server ||
    ztcIsHostMcpDisabledForBot(caller.id, server.name, disabledHostMcpIds) ||
    (caller.cwd && (await projectNamesIn(caller.agent, caller.cwd)).has(server.name))
  ) {
    return { on: false }
  }
  const recheckCaller = () => {
    const latest = callerTarget(runtime, caller)
    if (
      latest.relayOwner !== relayOwner ||
      (hostGen !== undefined && relay.hostRevocationGeneration?.(latest.relayOwner) !== hostGen)
    ) {
      throw notForCaller('This bot no longer uses this host’s MCP servers.')
    }
    if (ztcIsHostMcpDisabledForBot(caller.id, server.name, latest.disabledHostMcpIds)) {
      return null
    }
    return latest
  }
  const viaRelay = async (address: (origin: string) => string): Promise<McpServerConnection> => {
    // Re-check owner, opt-in, per-bot disablement, and revocation generation right before granting.
    const latest = recheckCaller()
    if (!latest) {
      return { on: false }
    }
    const { origin, token } = await relay.grant(
      latest.relayOwner,
      {
        ...(latest.botFolder ? { bot: latest.botFolder } : {}),
        host: folder
      },
      hostGen === undefined ? {} : { hostRevocationGeneration: hostGen }
    )
    return {
      on: true as const,
      url: address(origin),
      headers: { authorization: `Bearer ${token}` }
    }
  }
  if (!('url' in server)) {
    // A command Orca runs once for every agent is reached through the relay, as chats reach it.
    if ((await sharedMcpProcessServer(caller.id, folder))?.name === server.name) {
      return viaRelay((origin) => relayProcessUrl(origin, caller.id))
    }
    if (!recheckCaller()) {
      return { on: false }
    }
    const hasSecretEnv = Object.keys(server.env ?? {}).length > 0
    const hasVaultRefs = hasToolServerVaultRefs(server) || hasVaultRefToken(server.command)
    if (hasVaultRefs) {
      throw notForCaller(
        'Host MCP servers with vault credential references cannot be read directly; enable shared process mode instead.'
      )
    }
    if (isBotCliSession && hasSecretEnv) {
      throw notForCaller(
        'Host MCP servers with secret environment variables cannot be read directly by bot CLI sessions; enable shared process mode instead.'
      )
    }
    return { on: true, command: server.command, args: server.args, env: server.env ?? {} }
  }
  if (!server.credential) {
    if (!recheckCaller()) {
      return { on: false }
    }
    // Header values live in the credential store; one still in the file was never moved, so it
    // never launches (as SessionMcpTools refuses it).
    return Object.keys(server.headers ?? {}).length > 0
      ? { on: false }
      : { on: true, url: server.url, headers: {} }
  }
  const { credential } = server
  return viaRelay((origin) => relayToolUrl(origin, 'host', credential))
}
