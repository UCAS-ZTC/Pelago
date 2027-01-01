// Caller target resolution and workspace impersonation checks for `mcpServerConnection`.
import type { Bot } from '../../shared/bot-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { mcpServerWorkspaceKeyOf } from '../../shared/mcp-servers/mcp-servers'
import type { BotController } from '../bots/bot-controller'
import { BotGroupStore } from '../bots/bot-group-store'
import { botHomeFolder } from '../bots/bot-home'
import type { BotLookAroundStore } from '../bots/bot-look-around-store'
import { botOfCaller, botOfToken } from '../bots/bot-of-caller'
import { botOfSession } from '../bots/bot-session-tabs'
import { MCP_HOST_LIST_RELAY_OWNER } from '../bots/tool-relay/bot-tool-relay'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  getActiveBotCliAuth,
  type BotCliAuthSession
} from '../runtime/rpc/server/bot-cli-auth-tokens'
import {
  isBotHomeWorkspace,
  isRestrictedNonWorkspaceSession
} from '../runtime/rpc/server/workspace-cli-session-guard'
import type { McpLaunchWorkspace } from './mcp-host-list-launch'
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

export type McpConnectCallerRuntime = {
  bots: Pick<BotController, 'enabled' | 'list'>
  lookAround: Pick<BotLookAroundStore, 'botOfLook' | 'botOfTidyUp'>
  getExistingOrchestrationDb?: () => ConstructorParameters<typeof BotGroupStore>[0] | null
  getOrchestrationDb?: () => ConstructorParameters<typeof BotGroupStore>[0]
  pelagoPipelines?: {
    getBoundBotIdForSession?: (sessionId: string) => string | null
    hasActivePipelinesForSession?: (sessionId: string) => boolean
    isIsolatedWorktreeSession?: (sessionId: string) => boolean
  }
}

export type ResolvedMcpCallerTarget = {
  workspace: McpLaunchWorkspace
  relayOwner: string
  botFolder: string | undefined
  disabledHostMcpIds?: readonly string[]
  isBotCliSession: boolean
}

export const notForCaller = (message: string): McpServersError =>
  new McpServersError('mcp_server_not_for_caller', message)

function resolveTransportBot(runtime: McpConnectCallerRuntime, sessionId: string): Bot | null {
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

function targetForBot(bot: Bot, isBotCliSession: boolean): ResolvedMcpCallerTarget {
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
export function resolveMcpCallerTarget(
  runtime: McpConnectCallerRuntime,
  caller: McpConnectCaller,
  resolvedBotCliAuth?: BotCliAuthSession | null
): ResolvedMcpCallerTarget {
  if (caller.pairedDeviceId !== undefined) {
    throw notForCaller('Only agents on this host connect to its MCP servers.')
  }
  const botCliAuth =
    resolvedBotCliAuth !== undefined
      ? resolvedBotCliAuth
      : caller.botCliAuth !== undefined
        ? caller.botCliAuth
        : getActiveBotCliAuth()
  if (botCliAuth?.kind === 'shared-tool-process') {
    throw notForCaller('Shared tool processes cannot connect to this host’s MCP servers.')
  }
  if (botCliAuth?.kind === 'workspace') {
    if (caller.botToken) {
      throw notForCaller('Workspace CLI sessions cannot use a company employee botToken.')
    }
    if (
      caller.callerSessionId &&
      isRestrictedNonWorkspaceSession(runtime as never, caller.callerSessionId)
    ) {
      throw notForCaller(
        'Workspace CLI sessions cannot impersonate an employee, group member, or structured worker session.'
      )
    }
    if (isBotHomeWorkspace(runtime, caller.workspaceId)) {
      throw notForCaller('Workspace CLI sessions cannot access a company employee’s MCP servers.')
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
