// Live Host + Bot-private MCP bridge registry & default launch-server loader for Pelago Direct sessions.
import { createHash } from 'node:crypto'
import type { BotToolServer } from '../../shared/bot-tools'
import type { Bot, BotAgent } from '../../shared/bot-types'
import { mcpServerWorkspaceKeyOf } from '../../shared/mcp-servers/mcp-servers'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import { botHomeFolder } from '../bots/bot-home'
import { botToolEntries, readBotToolsSnapshot, type BotToolsSnapshot } from '../bots/bot-tools-file'
import { listMatterOutsideToolGrants } from '../bots/pelago-org/pelago-matter-request-grants'
import { subscribePelagoVaultChanges } from '../bots/pelago-vault/pelago-credential-vault-store'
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

/** Lives as long as its turn: a server that is ready later adds its tools at the end. */
export type PelagoDirectMcpTurnSnapshot = {
  tools: readonly PelagoDirectMcpToolMeta[]
  metaByName: ReadonlyMap<string, PelagoDirectMcpToolMeta>
  /** Not there and not on their way. */
  failedServers: readonly string[]
  /** Still starting; they may join while the turn runs. */
  startingServers?: readonly string[]
  extraSecrets: readonly string[]
}

export type LiveTurn = PelagoDirectMcpTurnSnapshot & {
  tools: PelagoDirectMcpToolMeta[]
  metaByName: Map<string, PelagoDirectMcpToolMeta>
  extraSecrets: string[]
}

export function buildDirectMcpTurnCatalog(
  servers: readonly BotToolServer[],
  handles: ReadonlyMap<string, PelagoDirectMcpServerHandle>,
  toolOwners: Map<string, { serverName: string; rawToolName: string }>,
  vaultSecrets: readonly string[],
  failedServers: readonly string[]
): LiveTurn {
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
        serverId: handle.serverId,
        serverTitle: handle.serverTitle,
        serverSource: handle.source,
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

/** Adds the tools of one server that connected later, to `toolOwners` and to the running turn, after what is there. */
export function rebuildDirectMcpServerToolOwners(
  serverName: string,
  handle: PelagoDirectMcpServerHandle | undefined,
  toolOwners: Map<string, { serverName: string; rawToolName: string }>,
  vaultSecrets: readonly string[],
  turn: LiveTurn | null = null
): void {
  if (!handle || !handle.isAlive() || [...toolOwners.values()].some((owner) => owner.serverName === serverName)) {
    return
  }
  const secrets = [...vaultSecrets, ...handle.extraSecrets]
  const usedNames = new Set<string>(toolOwners.keys())
  turn?.extraSecrets.push(...handle.extraSecrets)
  for (const rawTool of handle.tools) {
    if (toolOwners.size >= PELAGO_DIRECT_MAX_MCP_TOOLS_TOTAL) {
      return
    }
    const meta = buildPelagoDirectMcpToolMeta({
      serverId: handle.serverId,
      serverTitle: handle.serverTitle,
      serverSource: handle.source,
      serverName,
      serverDigest: handle.digest,
      rawTool,
      usedNames,
      secrets
    })
    turn?.tools.push(meta)
    turn?.metaByName.set(meta.qualifiedName, meta)
    toolOwners.set(meta.qualifiedName, { serverName, rawToolName: rawTool.name })
  }
}

export type PelagoDirectMcpLaunchSnapshot = {
  servers: BotToolServer[]
  serverIds?: ReadonlyMap<string, string | null>
  serverTitles?: ReadonlyMap<string, string>
  serverSources?: ReadonlyMap<string, 'host' | 'bot'>
  sharedProcesses: ReadonlyMap<string, string>
  digests: Record<string, string>
  hostFolder: string
}

export type DirectMcpRegistrableBridge = {
  readonly boundBotId: string | null
  closeIdleOrRevokedHandles: () => Promise<void>
  closeVaultBoundHandles: () => Promise<void>
}

const LIVE_BRIDGES = new Set<DirectMcpRegistrableBridge>()
let vaultChangeSubscribed = false

function ensureVaultChangeSubscription(): void {
  if (vaultChangeSubscribed) {
    return
  }
  vaultChangeSubscribed = true
  subscribePelagoVaultChanges((reason) => {
    if (reason === 'created') {
      return
    }
    void invalidatePelagoDirectMcpForVaultBindings()
  })
}

export function registerDirectMcpBridge(bridge: DirectMcpRegistrableBridge): void {
  ensureVaultChangeSubscription()
  LIVE_BRIDGES.add(bridge)
}

export function unregisterDirectMcpBridge(bridge: DirectMcpRegistrableBridge): void {
  LIVE_BRIDGES.delete(bridge)
}

/** Immediately closes MCP handles across active Pelago Direct sessions bound to `botId`. */
export async function invalidatePelagoDirectMcpForBot(botId: string): Promise<void> {
  const targets = [...LIVE_BRIDGES].filter((bridge) => bridge.boundBotId === botId)
  await Promise.allSettled(targets.map((bridge) => bridge.closeIdleOrRevokedHandles()))
}

/** Immediately closes vault-bound MCP handles across all active Pelago Direct sessions (on vault ACL/secret/dept changes). */
export async function invalidatePelagoDirectMcpForVaultBindings(): Promise<void> {
  await Promise.allSettled([...LIVE_BRIDGES].map((bridge) => bridge.closeVaultBoundHandles()))
}

function digestBotPrivateServer(server: BotToolServer, snapshot: BotToolsSnapshot): string {
  return createHash('sha256')
    .update('bot:')
    .update(JSON.stringify(server))
    .update(
      'url' in server && server.credential
        ? JSON.stringify(snapshot.credentials.get(server.credential) ?? null)
        : ''
    )
    .digest('hex')
}

export async function defaultLoadDirectMcpLaunchServers(args: {
  bot: Bot | null
  worktreeId: string | null
  sessionId?: string
  /** Whose list: servers may be meant for some programs only. */
  agent?: BotAgent
}): Promise<PelagoDirectMcpLaunchSnapshot> {
  const agent = args.agent ?? 'pelago-direct'
  const hostFolder = mcpHostListFolder()
  const servers: BotToolServer[] = []
  const serverIds = new Map<string, string | null>()
  const serverTitles = new Map<string, string>()
  const serverSources = new Map<string, 'host' | 'bot'>()
  const sharedProcesses = new Map<string, string>()
  const digests: Record<string, string> = {}
  const takenNames = new Set<string>()

  // 1. Bot-private MCP servers from `<botFolder>/.pelago/bot-tools.json` (take precedence on name collision).
  if (args.bot?.folder) {
    const botSnapshot = await readBotToolsSnapshot(botHomeFolder(args.bot)).catch(() => null)
    if (botSnapshot) {
      for (const { server } of botToolEntries(botSnapshot)) {
        if (takenNames.has(server.name)) {
          continue
        }
        takenNames.add(server.name)
        servers.push(server)
        serverIds.set(server.name, null)
        serverSources.set(server.name, 'bot')
        digests[server.name] = digestBotPrivateServer(server, botSnapshot)
      }
    }
  }

  // 2. Host-shared MCP servers from Settings -> MCP Servers (or task-scoped granted servers).
  const grantedMcpIds =
    args.bot && args.sessionId
      ? new Set(
          listMatterOutsideToolGrants({
            actorBotId: args.bot.id,
            sessionId: args.sessionId,
            targetKind: 'tool_mcp'
          }).map((g) => g.canonicalTarget)
        )
      : new Set<string>()
  const hostMcpAllowed = !args.bot || ztcBotHostMcpEnabled(args.bot.hostMcpServers)
  if (hostMcpAllowed || grantedMcpIds.size > 0) {
    const workspace = args.bot
      ? { botId: args.bot.id }
      : { key: args.worktreeId ? mcpServerWorkspaceKeyOf(args.worktreeId) : null }
    const excludeIds = args.bot?.disabledHostMcpIds?.filter((id) => !grantedMcpIds.has(id))
    const sharedHostSnapshot = readBotToolsSnapshot(hostFolder)
    const readHostOnce = () => sharedHostSnapshot
    const [res, entryRes] = await Promise.all([
      mcpServersWithDigestsForLaunch(
        agent,
        workspace,
        hostFolder,
        readHostOnce,
        excludeIds
      ),
      mcpServerEntriesForLaunch(agent, workspace, hostFolder, readHostOnce, excludeIds)
    ])
    const hostIds = new Map<string, string | null>(
      entryRes.entries.map((entry) => [entry.server.name, entry.id])
    )
    const hostEntries = botToolEntries(await sharedHostSnapshot)
    const hostTitles = new Map<string, string>(
      hostEntries.map(({ server, extras }) => [
        server.name,
        typeof extras.title === 'string' && extras.title ? extras.title : server.name
      ])
    )
    for (const server of res.servers) {
      if (takenNames.has(server.name)) {
        continue
      }
      const resolvedId = hostIds.get(server.name) ?? null
      if (!hostMcpAllowed && (!resolvedId || !grantedMcpIds.has(resolvedId))) {
        continue
      }
      takenNames.add(server.name)
      servers.push(server)
      serverIds.set(server.name, resolvedId)
      const title = hostTitles.get(server.name)
      if (title) {
        serverTitles.set(server.name, title)
      }
      serverSources.set(server.name, 'host')
      if (Object.hasOwn(res.digests, server.name)) {
        digests[server.name] = res.digests[server.name]!
      }
      const sharedId = res.sharedProcesses.get(server.name)
      if (sharedId) {
        sharedProcesses.set(server.name, sharedId)
      }
    }
  }

  return { servers, serverIds, serverTitles, serverSources, sharedProcesses, digests, hostFolder }
}
