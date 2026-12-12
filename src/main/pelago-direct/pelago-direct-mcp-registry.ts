// Live Host MCP bridge registry & default launch-server loader for Pelago Direct sessions.
import type { BotToolServer } from '../../shared/bot-tools'
import type { Bot } from '../../shared/bot-types'
import { mcpServerWorkspaceKeyOf } from '../../shared/mcp-servers/mcp-servers'
import { mcpHostListFolder } from '../mcp-servers/mcp-host-list-folder'
import {
  mcpServerEntriesForLaunch,
  mcpServersWithDigestsForLaunch
} from '../mcp-servers/mcp-host-list-launch'
import type { PelagoDirectMcpServerHandle } from './pelago-direct-mcp-client'
import {
  buildPelagoDirectMcpToolMeta,
  PELAGO_DIRECT_MAX_MCP_TOOLS_TOTAL,
  type PelagoDirectMcpToolMeta
} from './pelago-direct-mcp-schema'

export type PelagoDirectMcpTurnSnapshot = {
  tools: readonly PelagoDirectMcpToolMeta[]
  metaByName: ReadonlyMap<string, PelagoDirectMcpToolMeta>
  failedServers: readonly string[]
  extraSecrets: readonly string[]
}

export function buildDirectMcpTurnCatalog(
  servers: readonly BotToolServer[],
  handles: ReadonlyMap<string, PelagoDirectMcpServerHandle>,
  toolOwners: Map<string, { serverName: string; rawToolName: string }>,
  vaultSecrets: readonly string[],
  failedServers: readonly string[]
): PelagoDirectMcpTurnSnapshot {
  const extraSet = new Set<string>()
  for (const h of handles.values()) {
    for (const sec of h.extraSecrets) {
      extraSet.add(sec)
    }
  }
  const extraSecrets = [...extraSet]
  const allSecrets = [...vaultSecrets, ...extraSecrets]
  const usedNames = new Set<string>()
  const tools: PelagoDirectMcpToolMeta[] = []
  const metaByName = new Map<string, PelagoDirectMcpToolMeta>()
  toolOwners.clear()
  for (const server of servers) {
    const handle = handles.get(server.name)
    if (!handle || !handle.isAlive()) {
      continue
    }
    for (const rawTool of handle.tools) {
      if (tools.length >= PELAGO_DIRECT_MAX_MCP_TOOLS_TOTAL) {
        return { tools, metaByName, failedServers, extraSecrets }
      }
      const meta = buildPelagoDirectMcpToolMeta({
        serverName: server.name,
        serverDigest: handle.digest,
        rawTool,
        usedNames,
        secrets: allSecrets
      })
      tools.push(meta)
      metaByName.set(meta.qualifiedName, meta)
      toolOwners.set(meta.qualifiedName, { serverName: server.name, rawToolName: rawTool.name })
    }
  }
  return { tools, metaByName, failedServers, extraSecrets }
}

export type PelagoDirectMcpLaunchSnapshot = {
  servers: BotToolServer[]
  serverIds?: ReadonlyMap<string, string | null>
  sharedProcesses: ReadonlyMap<string, string>
  digests: Record<string, string>
  hostFolder: string
}

export type DirectMcpRegistrableBridge = {
  readonly boundBotId: string | null
  closeIdleOrRevokedHandles: () => Promise<void>
}

const LIVE_BRIDGES = new Set<DirectMcpRegistrableBridge>()

export function registerDirectMcpBridge(bridge: DirectMcpRegistrableBridge): void {
  LIVE_BRIDGES.add(bridge)
}

export function unregisterDirectMcpBridge(bridge: DirectMcpRegistrableBridge): void {
  LIVE_BRIDGES.delete(bridge)
}

/** Immediately closes Host MCP handles across active Pelago Direct sessions bound to `botId`. */
export async function invalidatePelagoDirectMcpForBot(botId: string): Promise<void> {
  const targets = [...LIVE_BRIDGES].filter((bridge) => bridge.boundBotId === botId)
  await Promise.allSettled(targets.map((bridge) => bridge.closeIdleOrRevokedHandles()))
}

export async function defaultLoadDirectMcpLaunchServers(args: {
  bot: Bot | null
  worktreeId: string | null
}): Promise<PelagoDirectMcpLaunchSnapshot> {
  const hostFolder = mcpHostListFolder()
  const workspace = args.bot
    ? ('any' as const)
    : { key: args.worktreeId ? mcpServerWorkspaceKeyOf(args.worktreeId) : null }
  const excludeIds = args.bot?.disabledHostMcpIds
  const [res, entryRes] = await Promise.all([
    mcpServersWithDigestsForLaunch('pelago-direct', workspace, hostFolder, undefined, excludeIds),
    mcpServerEntriesForLaunch('pelago-direct', workspace, hostFolder, undefined, excludeIds)
  ])
  const serverIds = new Map<string, string | null>(
    entryRes.entries.map((entry) => [entry.server.name, entry.id])
  )
  return { ...res, serverIds, hostFolder }
}
