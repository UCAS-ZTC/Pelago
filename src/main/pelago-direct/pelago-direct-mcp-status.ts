// Connection batching, live revocation checks, and `/mcp` tray status formatting for Pelago Direct MCP.
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { BotToolServer } from '../../shared/bot-tools'
import type { Bot } from '../../shared/bot-types'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import type { PelagoCompanyToolProblem } from '../../shared/ztc-bots/pelago-company-tool'
import { ztcIsHostMcpDisabledForBot } from '../../shared/ztc-bots/ztc-bot-shared-defaults'
import { botHomeFolder } from '../bots/bot-home'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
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
import { connectTimeoutOf, DirectMcpConnectError } from './pelago-direct-mcp-connect-parts'
import type { PelagoDirectMcpLaunchSnapshot } from './pelago-direct-mcp-registry'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const MAX_CONCURRENT_CONNECTS = 6

/** `detail`: words of the tool itself. */
export type DirectMcpFailure = { problem: PelagoCompanyToolProblem | null; detail?: string }

export function assertDirectMcpBotGrantLive(input: {
  disposed: boolean
  signal?: AbortSignal
  initialBotId: string | null
  liveBot: Bot | null
  actsForOwner: boolean
  source: 'host' | 'bot'
  hostRevGen?: number
  serverId?: string | null
  sessionId?: string
}): void {
  if (input.disposed || input.signal?.aborted) {
    throw new Error('Session closed or aborted before MCP grant.')
  }
  if (input.initialBotId === null) {
    return
  }
  const cur = input.liveBot
  const hasMatterGrant = Boolean(
    input.serverId &&
      input.sessionId &&
      hasMatterOutsideToolGrant({
        actorBotId: input.initialBotId,
        sessionId: input.sessionId,
        targetKind: 'tool_mcp',
        canonicalTarget: input.serverId
      })
  )
  const hostRevoked =
    input.source === 'host' &&
    !hasMatterGrant &&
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
  sessionId?: string
}): boolean {
  const { liveBot, handle } = input
  const hasMatterGrant = Boolean(
    handle.serverId &&
      input.sessionId &&
      hasMatterOutsideToolGrant({
        actorBotId: input.boundBotId,
        sessionId: input.sessionId,
        targetKind: 'tool_mcp',
        canonicalTarget: handle.serverId
      })
  )
  const hostRevoked =
    handle.source === 'host' &&
    !hasMatterGrant &&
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
  sessionId?: string
  vaultSecrets: readonly string[]
  callerVaultScope?: VaultProxyCallerScope
  vaultStore?: PelagoCredentialVaultStore
  signal?: AbortSignal
  isDisposed: () => boolean
  readLiveBot: () => Bot | null
  readActsForOwner: () => boolean
  handles: Map<string, PelagoDirectMcpServerHandle>
  lastFailedErrors: Map<string, string>
  /** What each failure said about the server. */
  lastProblems?: Map<string, DirectMcpFailure>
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
        const serverId = input.snapshot.serverIds?.get(server.name) ?? null
        const serverAllowHostRelay =
          allowHostRelay ||
          Boolean(
            input.initialBotId &&
              input.sessionId &&
              serverId &&
              hasMatterOutsideToolGrant({
                actorBotId: input.initialBotId,
                sessionId: input.sessionId,
                targetKind: 'tool_mcp',
                canonicalTarget: serverId
              })
          )
        return connectPelagoDirectMcpServer({
          server,
          serverId,
          serverTitle: input.snapshot.serverTitles?.get(server.name),
          source,
          allowHostRelay: serverAllowHostRelay,
          digest: Object.hasOwn(input.snapshot.digests, server.name)
            ? input.snapshot.digests[server.name]!
            : '',
          hostFolder: input.snapshot.hostFolder,
          sharedProcessId: input.snapshot.sharedProcesses.get(server.name),
          relayOwner,
          botFolder,
          hostRevocationGeneration: serverAllowHostRelay ? input.hostRevGen : undefined,
          verifyBeforeGrant: () =>
            assertDirectMcpBotGrantLive({
              disposed: input.isDisposed(),
              signal: input.signal,
              initialBotId: input.initialBotId,
              liveBot: input.readLiveBot(),
              actsForOwner: input.readActsForOwner(),
              source,
              hostRevGen: input.hostRevGen,
              serverId,
              sessionId: input.sessionId
            }),
          vaultSecrets: input.vaultSecrets,
          callerVaultScope: input.callerVaultScope,
          vaultStore: input.vaultStore,
          signal: input.signal,
          connectTimeoutMs: connectTimeoutOf(server),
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
            handle,
            sessionId: input.sessionId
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
          input.lastProblems?.delete(server.name)
        }
      } else if (!input.signal?.aborted) {
        failedServers.push(server.name)
        const { problem, detail } =
          res.reason instanceof DirectMcpConnectError ? res.reason : { problem: null, detail: undefined }
        const said = detail && scrubDirectToolText(detail, input.vaultSecrets).slice(0, 300)
        input.lastProblems?.set(server.name, { problem, ...(said ? { detail: said } : {}) })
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

export { buildDirectMcpStatusResult } from './pelago-direct-mcp-status-format'
