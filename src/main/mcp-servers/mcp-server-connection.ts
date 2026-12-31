// What `orca mcp connect` bridges an agent to, decided on the host for the session that started it.
// Only this host's own agents ask (the bridge always runs beside them), and never a Look around or a
// bot that hasn't opted in to the host list: those sessions get no host servers at launch either.
import {
  mcpServerWorkspaceKeyOf,
  normalizeMcpAgentId,
  type McpServerConnection
} from '../../shared/mcp-servers/mcp-servers'
import type { Bot } from '../../shared/bot-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { hasVaultRefToken } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { BotController } from '../bots/bot-controller'
import { BotGroupStore } from '../bots/bot-group-store'
import { botHomeFolder } from '../bots/bot-home'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import { ztcIsHostMcpDisabledForBot } from '../../shared/ztc-bots/ztc-bot-shared-defaults'
import type { BotLookAroundStore } from '../bots/bot-look-around-store'
import { botOfCaller, botOfToken } from '../bots/bot-of-caller'
import { botOfSession } from '../bots/bot-session-tabs'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import {
  botToolRelay,
  MCP_HOST_LIST_RELAY_OWNER,
  relayToolUrl,
  type BotToolRelay
} from '../bots/tool-relay/bot-tool-relay'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  getActiveBotCliAuth,
  type BotCliAuthSession
} from '../runtime/rpc/server/bot-cli-auth-tokens'
import { isAbsolute } from 'node:path'
import { readAgentProjectMcpServerNames } from './agent-configs/agent-mcp-config-read'
import { MCP_CONFIG_AGENTS } from './agent-configs/agent-mcp-config-locations'
import { relayProcessUrl } from '../bots/tool-relay/bot-tool-relay-grants'
import { mcpServerForLaunch, type McpLaunchWorkspace } from './mcp-host-list-launch'
import { sharedMcpProcessServer } from './mcp-shared-process-servers'
import { mcpHostListFolder } from './mcp-host-list-folder'
import { McpServersError } from './mcp-servers-error'

export type McpConnectCaller = {
  id: string
  agent: string
  workspaceId: string | null
  /** The agent's folder; a server its own project files name runs from there instead. */
  cwd?: string
  botToken?: string
  callerSessionId?: string
  pairedDeviceId?: string
  /** Transport-verified bot-cli auth session, when called from a sealed child shell. */
  botCliAuth?: BotCliAuthSession | null
}

type CallerRuntime = {
  bots: Pick<BotController, 'enabled' | 'list'>
  lookAround: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp'>
  getExistingOrchestrationDb?: () => ConstructorParameters<typeof BotGroupStore>[0] | null
  getOrchestrationDb?: () => ConstructorParameters<typeof BotGroupStore>[0]
  pelagoPipelines?: { getBoundBotIdForSession?: (sessionId: string) => string | null }
}

const notForCaller = (message: string): McpServersError =>
  new McpServersError('mcp_server_not_for_caller', message)

function resolveTransportBot(runtime: CallerRuntime, sessionId: string): Bot | null {
  if (!runtime.bots.enabled()) {
    return null
  }
  const direct = botOfSession(runtime.bots, sessionId)
  if (direct) {
    return direct
  }
  const lookBotId =
    runtime.lookAround.botOfLook(sessionId) ?? runtime.lookAround.botOfTidyUp(sessionId)
  if (lookBotId) {
    return runtime.bots.list().find((entry) => entry.id === lookBotId) ?? null
  }
  if (isBotGroupMemberSession(sessionId)) {
    const orchestration = runtime.getExistingOrchestrationDb?.() ?? runtime.getOrchestrationDb?.()
    const member = orchestration
      ? new BotGroupStore(orchestration).memberOf(sessionId)?.member
      : undefined
    if (member) {
      return runtime.bots.list().find((entry) => entry.id === member.botId) ?? null
    }
  }
  const pipelineBotId = runtime.pelagoPipelines?.getBoundBotIdForSession?.(sessionId)
  if (pipelineBotId) {
    return runtime.bots.list().find((entry) => entry.id === pipelineBotId) ?? null
  }
  const workspaceId =
    getStructuredAgentSessionHost()?.deps?.store?.getConversation(sessionId)?.location
      ?.workspaceId ?? null
  return workspaceId ? botOfHomeWorkspace(runtime.bots.list(), workspaceId) : null
}

function targetForBot(bot: Bot, isBotCliSession: boolean) {
  if (bot.paused) {
    throw notForCaller(`${bot.name} is paused and cannot use this host’s MCP servers.`)
  }
  if (!ztcBotHostMcpEnabled(bot.hostMcpServers)) {
    throw notForCaller(`${bot.name} doesn’t use this host’s MCP servers.`)
  }
  // ZTC: bots inherit all enabled host MCP servers across workspaces, minus per-bot exclusions.
  return {
    workspace: { botId: bot.id },
    relayOwner: bot.id,
    botFolder: botHomeFolder(bot),
    disabledHostMcpIds: bot.disabledHostMcpIds,
    isBotCliSession
  }
}

/** Where the caller's session may take servers from, and who owns its relay token. */
function callerTarget(
  runtime: CallerRuntime,
  caller: McpConnectCaller
): {
  workspace: McpLaunchWorkspace
  relayOwner: string
  botFolder: string | undefined
  disabledHostMcpIds?: readonly string[]
  isBotCliSession: boolean
} {
  if (caller.pairedDeviceId !== undefined) {
    throw notForCaller('Only agents on this host connect to its MCP servers.')
  }
  const botCliAuth = caller.botCliAuth !== undefined ? caller.botCliAuth : getActiveBotCliAuth()
  if (botCliAuth?.kind === 'shared-tool-process') {
    throw notForCaller('Shared tool processes cannot connect to this host’s MCP servers.')
  }
  if (botCliAuth?.kind === 'session') {
    const authSessionId = botCliAuth.sessionId
    if (
      runtime.lookAround.botOfLook(authSessionId) !== null ||
      runtime.lookAround.botOfTidyUp(authSessionId) !== null
    ) {
      throw notForCaller('A read-only session gets no MCP servers.')
    }
    if (caller.callerSessionId && caller.callerSessionId !== authSessionId) {
      throw notForCaller('callerSessionId does not match the authenticated bot session.')
    }
    const transportBot = resolveTransportBot(runtime, authSessionId)
    if (caller.botToken) {
      const byToken = botOfToken(runtime, caller.botToken, undefined)
      if (byToken.kind === 'ended') {
        throw notForCaller('This bot run’s Orca token has ended.')
      }
      if (byToken.kind === 'bot' && (!transportBot || transportBot.id !== byToken.bot.id)) {
        throw notForCaller('botToken does not match the authenticated bot session.')
      }
    }
    if (transportBot) {
      return targetForBot(transportBot, true)
    }
    const actualWorkspaceId =
      getStructuredAgentSessionHost()?.deps?.store?.getConversation(authSessionId)?.location
        ?.workspaceId ?? null
    if (!actualWorkspaceId) {
      throw notForCaller('Unknown session cannot connect to this host’s MCP servers.')
    }
    return {
      workspace: { key: mcpServerWorkspaceKeyOf(actualWorkspaceId) },
      relayOwner: MCP_HOST_LIST_RELAY_OWNER,
      botFolder: undefined,
      isBotCliSession: true
    }
  }
  const session = caller.callerSessionId
  if (
    session &&
    (runtime.lookAround.botOfLook(session) !== null ||
      runtime.lookAround.botOfTidyUp(session) !== null)
  ) {
    throw notForCaller('A read-only session gets no MCP servers.')
  }
  const byToken = botOfToken(runtime, caller.botToken, undefined)
  if (byToken.kind === 'ended') {
    throw notForCaller('This bot run’s Orca token has ended.')
  }
  // An agent that starts its MCP servers with a bare environment drops the token and session id;
  // its working folder still names the bot's home.
  const bot =
    byToken.kind === 'bot'
      ? byToken.bot
      : (botOfCaller(runtime, session, undefined) ??
        (runtime.bots.enabled()
          ? botOfHomeWorkspace(runtime.bots.list(), caller.workspaceId)
          : null))
  if (bot) {
    return targetForBot(bot, false)
  }
  return {
    workspace: {
      key: caller.workspaceId === null ? null : mcpServerWorkspaceKeyOf(caller.workspaceId)
    },
    relayOwner: MCP_HOST_LIST_RELAY_OWNER,
    botFolder: undefined,
    isBotCliSession: false
  }
}

/** Every server name the agent's own project files in `cwd` define (`.cursor/mcp.json`, `.mcp.json`, etc.). */
async function projectNamesIn(agent: string, cwd: string): Promise<Set<string>> {
  const normalized = normalizeMcpAgentId(agent)
  const configAgent = MCP_CONFIG_AGENTS.find((known) => known === normalized)
  if (!configAgent || !isAbsolute(cwd)) {
    return new Set()
  }
  return readAgentProjectMcpServerNames(configAgent, cwd)
}

export async function mcpServerConnection(
  runtime: CallerRuntime,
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
    const hasVaultArgs =
      hasVaultRefToken(server.command) || server.args.some((arg) => hasVaultRefToken(arg))
    if (isBotCliSession && (hasSecretEnv || hasVaultArgs)) {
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
