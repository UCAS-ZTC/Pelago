// Connection batching, live revocation checks, and `/mcp` tray status formatting for Pelago Direct MCP.
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type {
  AgentSessionMcpResult,
  AgentSessionMcpServer
} from '../../shared/agent-session/options/protocol/agent-session-mcp'
import { ORCA_MCP_SOURCE } from '../../shared/agent-session/view/agent-session-mcp-server-presentation'
import type { BotToolServer } from '../../shared/bot-tools'
import type { Bot } from '../../shared/bot-types'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import { ztcIsHostMcpDisabledForBot } from '../../shared/ztc-bots/ztc-bot-shared-defaults'
import { botHomeFolder } from '../bots/bot-home'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { MCP_HOST_LIST_RELAY_OWNER } from '../bots/tool-relay/bot-tool-relay-grants'
import {
  getPelagoVaultRevision,
  type PelagoCredentialVaultStore,
  type VaultProxyCallerScope
} from '../bots/pelago-vault/pelago-credential-vault-store'
import {
  connectPelagoDirectMcpServer,
  type PelagoDirectMcpServerHandle
} from './pelago-direct-mcp-client'
import type { PelagoDirectMcpLaunchSnapshot } from './pelago-direct-mcp-registry'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const MAX_CONCURRENT_CONNECTS = 6

export function assertDirectMcpBotGrantLive(input: {
  disposed: boolean
  signal?: AbortSignal
  initialBotId: string | null
  liveBot: Bot | null
  actsForOwner: boolean
  source: 'host' | 'bot'
  hostRevGen?: number
}): void {
  if (input.disposed || input.signal?.aborted) {
    throw new Error('Session closed or aborted before MCP grant.')
  }
  if (input.initialBotId === null) {
    return
  }
  const cur = input.liveBot
  const hostRevoked =
    input.source === 'host' &&
    (!cur ||
      !ztcBotHostMcpEnabled(cur.hostMcpServers) ||
      (input.hostRevGen !== undefined &&
        botToolRelay.hostRevocationGeneration(input.initialBotId) !== input.hostRevGen))
  if (!cur || cur.id !== input.initialBotId || cur.paused || !input.actsForOwner || hostRevoked) {
    throw new Error('Bot MCP access was revoked.')
  }
}

export function isDirectMcpHandleRevoked(input: {
  boundBotId: string
  liveBot: Bot | null
  actsForOwner: boolean
  handle: PelagoDirectMcpServerHandle
}): boolean {
  const { liveBot, handle } = input
  const hostRevoked =
    handle.source === 'host' &&
    (!liveBot ||
      !ztcBotHostMcpEnabled(liveBot.hostMcpServers) ||
      ztcIsHostMcpDisabledForBot(handle.serverId, handle.serverName, liveBot.disabledHostMcpIds))
  return (
    !liveBot ||
    liveBot.id !== input.boundBotId ||
    liveBot.paused ||
    !input.actsForOwner ||
    hostRevoked
  )
}

export async function connectDirectMcpServerBatch(input: {
  servers: readonly BotToolServer[]
  snapshot: PelagoDirectMcpLaunchSnapshot
  latestBot: Bot | null
  initialBotId: string | null
  hostRevGen?: number
  vaultSecrets: readonly string[]
  callerVaultScope?: VaultProxyCallerScope
  vaultStore?: PelagoCredentialVaultStore
  signal?: AbortSignal
  isDisposed: () => boolean
  readLiveBot: () => Bot | null
  readActsForOwner: () => boolean
  handles: Map<string, PelagoDirectMcpServerHandle>
  lastFailedErrors: Map<string, string>
  createTransport?: (server: BotToolServer) => Promise<Transport>
}): Promise<string[]> {
  const failedServers: string[] = []
  const relayOwner = input.latestBot ? input.latestBot.id : MCP_HOST_LIST_RELAY_OWNER
  const botFolder = input.latestBot?.folder ? botHomeFolder(input.latestBot) : undefined
  const allowHostRelay = !input.latestBot || ztcBotHostMcpEnabled(input.latestBot.hostMcpServers)
  for (let i = 0; i < input.servers.length; i += MAX_CONCURRENT_CONNECTS) {
    if (input.isDisposed() || input.signal?.aborted) {
      break
    }
    const batch = input.servers.slice(i, i + MAX_CONCURRENT_CONNECTS)
    const results = await Promise.allSettled(
      batch.map((server) => {
        const source = input.snapshot.serverSources?.get(server.name) ?? 'host'
        return connectPelagoDirectMcpServer({
          server,
          serverId: input.snapshot.serverIds?.get(server.name) ?? null,
          serverTitle: input.snapshot.serverTitles?.get(server.name),
          source,
          allowHostRelay,
          digest: Object.hasOwn(input.snapshot.digests, server.name)
            ? input.snapshot.digests[server.name]!
            : '',
          hostFolder: input.snapshot.hostFolder,
          sharedProcessId: input.snapshot.sharedProcesses.get(server.name),
          relayOwner,
          botFolder,
          hostRevocationGeneration: allowHostRelay ? input.hostRevGen : undefined,
          verifyBeforeGrant: () =>
            assertDirectMcpBotGrantLive({
              disposed: input.isDisposed(),
              signal: input.signal,
              initialBotId: input.initialBotId,
              liveBot: input.readLiveBot(),
              actsForOwner: input.readActsForOwner(),
              source,
              hostRevGen: input.hostRevGen
            }),
          vaultSecrets: input.vaultSecrets,
          callerVaultScope: input.callerVaultScope,
          vaultStore: input.vaultStore,
          signal: input.signal,
          createTransport: input.createTransport
        })
      })
    )
    for (let j = 0; j < batch.length; j += 1) {
      const server = batch[j]!
      const res = results[j]!
      if (res.status === 'fulfilled') {
        const handle = res.value
        const vaultDrifted =
          handle.boundVaultBindings.length > 0 && handle.vaultRevision !== getPelagoVaultRevision()
        const botRevoked =
          input.initialBotId !== null &&
          isDirectMcpHandleRevoked({
            boundBotId: input.initialBotId,
            liveBot: input.readLiveBot(),
            actsForOwner: input.readActsForOwner(),
            handle
          })
        if (input.isDisposed() || input.signal?.aborted || vaultDrifted || botRevoked) {
          await handle.close()
          if (vaultDrifted || botRevoked) {
            failedServers.push(server.name)
            input.lastFailedErrors.set(server.name, 'MCP vault or bot authorization was revoked during connect.')
          }
        } else {
          const prior = input.handles.get(server.name)
          if (prior && prior !== handle) {
            await prior.close()
          }
          input.handles.set(server.name, handle)
          input.lastFailedErrors.delete(server.name)
        }
      } else {
        failedServers.push(server.name)
        const msg = scrubDirectToolText(
          res.reason instanceof Error ? res.reason.message : String(res.reason),
          input.vaultSecrets
        ).slice(0, 300)
        input.lastFailedErrors.set(server.name, msg)
        console.warn(`[pelago-direct-mcp] Failed to connect "${server.name}": ${msg}`)
      }
    }
  }
  return failedServers
}

export function isDirectMcpBotAccessDenied(
  initialBotId: string | null,
  latestBot: Bot | null,
  ownerOk: boolean
): boolean {
  if (initialBotId !== null) {
    return !latestBot || latestBot.id !== initialBotId || !ownerOk || latestBot.paused
  }
  // A non-bot-home bridge (`initialBotId === null`) must NEVER accept a non-null Bot identity.
  return latestBot !== null
}

export async function pruneStaleDirectMcpHandles(
  handles: Map<string, PelagoDirectMcpServerHandle>,
  snapshot: PelagoDirectMcpLaunchSnapshot,
  currentVaultScopeKey?: string
): Promise<void> {
  const desiredByName = new Map(snapshot.servers.map((s) => [s.name, s]))
  const stale: PelagoDirectMcpServerHandle[] = []
  for (const [name, handle] of handles) {
    const exp = Object.hasOwn(snapshot.digests, name) ? snapshot.digests[name] : ''
    const src = snapshot.serverSources?.get(name) ?? 'host'
    const vaultStale =
      handle.boundVaultBindings.length > 0 &&
      (handle.vaultRevision !== getPelagoVaultRevision() ||
        (currentVaultScopeKey !== undefined && handle.vaultScopeKey !== currentVaultScopeKey))
    if (
      !desiredByName.has(name) ||
      !handle.isAlive() ||
      handle.digest !== exp ||
      handle.source !== src ||
      vaultStale
    ) {
      handles.delete(name)
      stale.push(handle)
    }
  }
  if (stale.length > 0) {
    await Promise.allSettled(stale.map((h) => h.close()))
  }
}

export async function closeVaultBoundDirectMcpHandles(
  handles: Map<string, PelagoDirectMcpServerHandle>,
  toolOwners: Map<string, { serverName: string; rawToolName: string }>
): Promise<void> {
  const stale: PelagoDirectMcpServerHandle[] = []
  for (const [name, handle] of handles) {
    if (handle.boundVaultBindings.length > 0) {
      handles.delete(name)
      for (const [qualified, owner] of toolOwners) {
        if (owner.serverName === name) {
          toolOwners.delete(qualified)
        }
      }
      stale.push(handle)
    }
  }
  if (stale.length > 0) {
    await Promise.allSettled(stale.map((h) => h.close()))
  }
}

export function buildDirectMcpStatusResult(input: {
  snapshot: PelagoDirectMcpLaunchSnapshot
  handles: ReadonlyMap<string, PelagoDirectMcpServerHandle>
  lastFailedErrors: ReadonlyMap<string, string>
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
      status: err ? 'failed' : 'not-started',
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
