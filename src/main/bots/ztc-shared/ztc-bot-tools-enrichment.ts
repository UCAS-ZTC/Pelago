// ZTC bot tool enrichment: extends inherited MCP inspection to all configured agents and surfaces
// effective host-shared MCP servers (workspace='any' minus per-bot exclusions) for CLI and UI.
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import type {
  AgentSessionMcpServer,
  AgentSessionMcpServerStatus
} from '../../../shared/agent-session/options/protocol/agent-session-mcp'
import { ORCA_MCP_SOURCE } from '../../../shared/agent-session/view/agent-session-mcp-server-presentation'
import type { BotHostSharedTool, BotInheritedTool, BotTools } from '../../../shared/bot-tools'
import { redactedBotToolDetail } from '../bot-tool-redaction'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import {
  mcpServerWorkspaceKeyOf,
  normalizeMcpAgentId
} from '../../../shared/mcp-servers/mcp-servers'
import { isOrcaOwnedAgentMcpServer } from '../../../shared/mcp/agent-mcp-config-entry'
import {
  ztcBotHostMcpEnabled,
  ztcIsHostMcpDisabledForBot
} from '../../../shared/ztc-bots/ztc-bot-shared-defaults'
import {
  MCP_CONFIG_AGENTS,
  type AgentMcpConfigContext,
  type McpConfigAgent
} from '../../mcp-servers/agent-configs/agent-mcp-config-locations'
import { readAgentMcpServerNames } from '../../mcp-servers/agent-configs/agent-mcp-config-read'
import { mcpHostListFolder } from '../../mcp-servers/mcp-host-list-folder'
import { mcpServerEntriesForLaunch } from '../../mcp-servers/mcp-host-list-launch'
import { botToolsPath } from '../bot-tools-path'
import type { BotToolsHome } from '../bot-tools-home'
import { readCodexInheritedToolNames } from '../bot-tools-codex'

function toMcpConfigAgent(agent: string): McpConfigAgent | null {
  const normalized = normalizeMcpAgentId(agent)
  return MCP_CONFIG_AGENTS.find((known) => known === normalized) ?? null
}

/**
 * Reads native user-level MCP servers inherited by a bot's non-Claude agent across all supported
 * config agents (Codex, OpenCode, Pi, Cursor, Grok, Droid, Copilot, Antigravity, Gemini, Amp).
 */
export async function readZtcBotInheritedTools(cli: BotToolsHome): Promise<BotInheritedTool[]> {
  if (cli.agent === 'codex') {
    const names = cli.accountHome ? await readCodexInheritedToolNames(cli.accountHome) : []
    return names.map((name) => ({ name }))
  }
  const configAgent = toMcpConfigAgent(cli.agent)
  if (!configAgent) {
    return []
  }
  const context: AgentMcpConfigContext = {
    homeDir: homedir(),
    env: process.env,
    platform: process.platform
  }
  try {
    const { names, servers } = await readAgentMcpServerNames(configAgent, context)
    const orcaOwnedNames = new Set(
      servers
        .filter((entry) => isOrcaOwnedAgentMcpServer(entry.server))
        .map((entry) => entry.configName)
    )
    const seen = new Set<string>()
    const result: BotInheritedTool[] = []
    for (const entry of names) {
      if (entry.disabled || orcaOwnedNames.has(entry.name) || seen.has(entry.name)) {
        continue
      }
      seen.add(entry.name)
      result.push({ name: entry.name })
    }
    return result
  } catch {
    return []
  }
}

/**
 * Reads the host's Settings -> MCP Servers entries available to `agent` (across all workspaces),
 * annotated with whether each server is muted on this bot via `disabledHostMcpIds`.
 */
export async function readZtcBotHostSharedTools(
  agent: BotAgent,
  hostMcpEnabled: boolean,
  disabledHostMcpIds?: readonly string[],
  folder = mcpHostListFolder(),
  botId?: string
): Promise<BotHostSharedTool[]> {
  if (!hostMcpEnabled) {
    return []
  }
  try {
    const { entries } = await mcpServerEntriesForLaunch(agent, botId ? { botId } : 'any', folder)
    return entries.map(({ id, server }) => ({
      id,
      name: server.name,
      detail: redactedBotToolDetail(server),
      ...(ztcIsHostMcpDisabledForBot(id, server.name, disabledHostMcpIds)
        ? { disabled: true as const }
        : {})
    }))
  } catch {
    return []
  }
}

export async function enrichZtcBotToolsList(
  bot: Pick<Bot, 'id' | 'agent' | 'hostMcpServers' | 'disabledHostMcpIds'>,
  tools: BotTools
): Promise<BotTools> {
  const hostMcpServers = ztcBotHostMcpEnabled(bot.hostMcpServers)
  const hostShared = await readZtcBotHostSharedTools(
    bot.agent,
    hostMcpServers,
    bot.disabledHostMcpIds,
    undefined,
    bot.id
  )
  return {
    ...tools,
    hostMcpServers,
    hostShared,
    ...(bot.disabledHostMcpIds?.length ? { disabledHostMcpIds: bot.disabledHostMcpIds } : {})
  }
}

export type ZtcKnownMcpBot = {
  id?: string
  folder: string
  hostMcpServers: boolean
  disabledHostMcpIds?: readonly string[]
}

async function readBotOwnToolNamesAsync(folder: string): Promise<string[]> {
  try {
    const raw = await readFile(botToolsPath(folder), 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !('servers' in parsed)) {
      return []
    }
    const { servers } = parsed
    if (!Array.isArray(servers)) {
      return []
    }
    const names: string[] = []
    for (const entry of servers) {
      if (entry && typeof entry === 'object' && 'name' in entry && typeof entry.name === 'string') {
        names.push(entry.name)
      }
    }
    return names
  } catch {
    return []
  }
}

export async function readZtcAtRestBotOwn(
  bot: ZtcKnownMcpBot | undefined,
  status: AgentSessionMcpServerStatus
): Promise<{ rows: AgentSessionMcpServer[]; names: Set<string>; skipHost: boolean } | null> {
  if (!bot) {
    return null
  }
  const serverNames = await readBotOwnToolNamesAsync(bot.folder)
  const names = new Set<string>()
  const rows: AgentSessionMcpServer[] = serverNames.map((name) => {
    names.add(name)
    return {
      name,
      status,
      source: ORCA_MCP_SOURCE,
      toolCount: null,
      error: null,
      canSignIn: false,
      canReconnect: false,
      canToggle: false
    }
  })
  return { rows, names, skipHost: !bot.hostMcpServers }
}

export async function readZtcAtRestLaunchEntries(
  launch: { agent: string; workspaceId: string; bot?: ZtcKnownMcpBot },
  folder: string,
  status: AgentSessionMcpServerStatus,
  options?: { skipHost?: boolean }
) {
  const botOwn = await readZtcAtRestBotOwn(launch.bot, status)
  if (botOwn?.skipHost || options?.skipHost) {
    return { botOwn, entries: [] }
  }
  const workspace = launch.bot
    ? { botId: launch.bot.id ?? '' }
    : { key: mcpServerWorkspaceKeyOf(launch.workspaceId) }
  const { entries } = await mcpServerEntriesForLaunch(
    launch.agent,
    workspace,
    folder,
    undefined,
    launch.bot?.disabledHostMcpIds
  )
  return { botOwn, entries }
}
