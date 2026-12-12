// Session-scoped zero-idle Host MCP bridge for Pelago Direct (serialized, live revocation, 5m idle reap).
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type { BotToolServer } from '../../shared/bot-tools'
import type { Bot } from '../../shared/bot-types'
import { ztcBotHostMcpEnabled } from '../../shared/ztc-bot-host-mcp-default'
import { ztcIsHostMcpDisabledForBot } from '../../shared/ztc-bots/ztc-bot-shared-defaults'
import { botHomeFolder } from '../bots/bot-home'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { MCP_HOST_LIST_RELAY_OWNER } from '../bots/tool-relay/bot-tool-relay-grants'
import {
  connectPelagoDirectMcpServer,
  type PelagoDirectMcpServerHandle
} from './pelago-direct-mcp-client'
import {
  buildDirectMcpTurnCatalog,
  defaultLoadDirectMcpLaunchServers,
  registerDirectMcpBridge,
  unregisterDirectMcpBridge,
  type PelagoDirectMcpLaunchSnapshot,
  type PelagoDirectMcpTurnSnapshot
} from './pelago-direct-mcp-registry'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export {
  invalidatePelagoDirectMcpForBot,
  type PelagoDirectMcpLaunchSnapshot,
  type PelagoDirectMcpTurnSnapshot
} from './pelago-direct-mcp-registry'

const IDLE_CLOSE_MS = 5 * 60_000
const MAX_CONCURRENT_CONNECTS = 6

export type PelagoDirectMcpBridgeDeps = {
  loadLaunchServers?: (args: {
    bot: Bot | null
    worktreeId: string | null
  }) => Promise<PelagoDirectMcpLaunchSnapshot>
  createTransport?: (server: BotToolServer) => Promise<Transport>
  idleCloseMs?: number
}

const emptySnap = (): PelagoDirectMcpTurnSnapshot => ({
  tools: [],
  metaByName: new Map(),
  failedServers: [],
  extraSecrets: []
})

/** Manages authorized Host MCP server connections for one Pelago Direct session with zero idle overhead. */
export class PelagoDirectMcpBridge {
  private readonly handles = new Map<string, PelagoDirectMcpServerHandle>()
  private readonly toolOwners = new Map<string, { serverName: string; rawToolName: string }>()
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private activeTurns = 0
  private opChain: Promise<void> = Promise.resolve()
  private liveReadBot: (() => Bot | null) | null = null
  private liveReadActsForOwner: (() => boolean) | null = null
  private _boundBotId: string | null = null

  constructor(private readonly deps: PelagoDirectMcpBridgeDeps = {}) {
    registerDirectMcpBridge(this)
  }

  get boundBotId(): string | null {
    return this._boundBotId
  }
  get activeServerCount(): number {
    return this.handles.size
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer)
      this.idleTimer = null
    }
  }

  private scheduleIdleClose(): void {
    this.clearIdleTimer()
    if (this.disposed || this.activeTurns > 0 || this.handles.size === 0) {
      return
    }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.activeTurns === 0) {
        void this.enqueue(() => this.closeAllHandles())
      }
    }, this.deps.idleCloseMs ?? IDLE_CLOSE_MS)
    this.idleTimer.unref()
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(fn, fn)
    this.opChain = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private async closeAllHandles(): Promise<void> {
    this.clearIdleTimer()
    const current = [...this.handles.values()]
    this.handles.clear()
    this.toolOwners.clear()
    await Promise.allSettled(current.map((h) => h.close()))
  }

  async closeIdleOrRevokedHandles(): Promise<void> {
    await this.enqueue(() => this.closeAllHandles())
  }

  /** Must be called in the turn `finally` block paired with `prepareForTurn`. */
  endTurn(): void {
    this.activeTurns = Math.max(0, this.activeTurns - 1)
    if (this.activeTurns === 0) {
      this.scheduleIdleClose()
    }
  }

  /** Resolves authorized Host MCP servers for the upcoming turn and returns their 4-dialect IR tool catalog. */
  async prepareForTurn(input: {
    bot: Bot | null
    readBot?: () => Bot | null
    actsForOwner?: boolean
    readActsForOwner?: () => boolean
    worktreeId: string | null
    readOnlyMode: ReadOnlySessionMode | null
    vaultSecrets?: readonly string[]
    signal?: AbortSignal
  }): Promise<PelagoDirectMcpTurnSnapshot> {
    this.activeTurns += 1
    this.clearIdleTimer()
    this.liveReadBot = input.readBot ?? (() => input.bot)
    this.liveReadActsForOwner = input.readActsForOwner ?? (() => input.actsForOwner !== false)
    this._boundBotId = input.bot?.id ?? null
    const hostRevGen = input.bot ? botToolRelay.hostRevocationGeneration(input.bot.id) : undefined
    const initialBotId = input.bot?.id ?? null

    return this.enqueue(async () => {
      const latestBot = this.liveReadBot?.() ?? input.bot
      const ownerOk = this.liveReadActsForOwner?.() ?? true
      if (
        this.disposed ||
        input.signal?.aborted ||
        input.readOnlyMode !== null ||
        (latestBot &&
          (!ownerOk || latestBot.paused || !ztcBotHostMcpEnabled(latestBot.hostMcpServers)))
      ) {
        await this.closeAllHandles()
        return emptySnap()
      }
      let snapshot: PelagoDirectMcpLaunchSnapshot
      try {
        const loader = this.deps.loadLaunchServers ?? defaultLoadDirectMcpLaunchServers
        snapshot = await loader({ bot: latestBot, worktreeId: input.worktreeId })
      } catch {
        await this.closeAllHandles()
        return emptySnap()
      }
      if (this.disposed || input.signal?.aborted || snapshot.servers.length === 0) {
        await this.closeAllHandles()
        return emptySnap()
      }
      const desiredByName = new Map(snapshot.servers.map((s) => [s.name, s]))
      const stale: PelagoDirectMcpServerHandle[] = []
      for (const [name, handle] of this.handles) {
        const exp = Object.hasOwn(snapshot.digests, name) ? snapshot.digests[name] : ''
        if (!desiredByName.has(name) || !handle.isAlive() || handle.digest !== exp) {
          this.handles.delete(name)
          stale.push(handle)
        }
      }
      if (stale.length > 0) {
        await Promise.allSettled(stale.map((h) => h.close()))
      }

      const toConnect = snapshot.servers.filter((s) => !this.handles.has(s.name))
      const failedServers: string[] = []
      const relayOwner = latestBot ? latestBot.id : MCP_HOST_LIST_RELAY_OWNER
      const botFolder = latestBot?.folder ? botHomeFolder(latestBot) : undefined
      const vaultSecrets = input.vaultSecrets ?? []
      const verifyBeforeGrant = (): void => {
        if (this.disposed || input.signal?.aborted) {
          throw new Error('Session closed or aborted before Host MCP grant.')
        }
        if (initialBotId !== null) {
          const cur = this.liveReadBot?.() ?? null
          if (
            !cur ||
            cur.id !== initialBotId ||
            cur.paused ||
            !ztcBotHostMcpEnabled(cur.hostMcpServers) ||
            !(this.liveReadActsForOwner?.() ?? true) ||
            (hostRevGen !== undefined &&
              botToolRelay.hostRevocationGeneration(initialBotId) !== hostRevGen)
          ) {
            throw new Error('Bot Host MCP access was revoked.')
          }
        }
      }

      for (let i = 0; i < toConnect.length; i += MAX_CONCURRENT_CONNECTS) {
        if (this.disposed || input.signal?.aborted) {
          break
        }
        const batch = toConnect.slice(i, i + MAX_CONCURRENT_CONNECTS)
        const results = await Promise.allSettled(
          batch.map((server) =>
            connectPelagoDirectMcpServer({
              server,
              serverId: snapshot.serverIds?.get(server.name) ?? null,
              digest: Object.hasOwn(snapshot.digests, server.name)
                ? snapshot.digests[server.name]!
                : '',
              hostFolder: snapshot.hostFolder,
              sharedProcessId: snapshot.sharedProcesses.get(server.name),
              relayOwner,
              botFolder,
              hostRevocationGeneration: hostRevGen,
              verifyBeforeGrant,
              vaultSecrets,
              signal: input.signal,
              createTransport: this.deps.createTransport
            })
          )
        )
        for (let j = 0; j < batch.length; j += 1) {
          const server = batch[j]!
          const res = results[j]!
          if (res.status === 'fulfilled') {
            if (this.disposed || input.signal?.aborted) {
              await res.value.close()
            } else {
              const prior = this.handles.get(server.name)
              if (prior && prior !== res.value) {
                await prior.close()
              }
              this.handles.set(server.name, res.value)
            }
          } else {
            failedServers.push(server.name)
            const msg = scrubDirectToolText(
              res.reason instanceof Error ? res.reason.message : String(res.reason),
              vaultSecrets
            ).slice(0, 300)
            console.warn(`[pelago-direct-mcp] Failed to connect "${server.name}": ${msg}`)
          }
        }
      }
      if (this.disposed || input.signal?.aborted) {
        await this.closeAllHandles()
        return emptySnap()
      }
      return buildDirectMcpTurnCatalog(
        snapshot.servers,
        this.handles,
        this.toolOwners,
        vaultSecrets,
        failedServers
      )
    })
  }

  /** Invokes one exposed MCP tool by its qualified name (`mcp__<server>__<tool>`), enforcing live revocation. */
  async callTool(
    qualifiedName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{ text: string; isError: boolean }> {
    const owner = this.toolOwners.get(qualifiedName)
    if (!owner) {
      return { text: `Unknown MCP tool "${qualifiedName}".`, isError: true }
    }
    const handle = this.handles.get(owner.serverName)
    if (!handle || !handle.isAlive()) {
      return { text: `MCP server "${owner.serverName}" is no longer connected.`, isError: true }
    }
    if (this._boundBotId !== null) {
      const liveBot = this.liveReadBot?.() ?? null
      if (
        !liveBot ||
        liveBot.id !== this._boundBotId ||
        liveBot.paused ||
        !(this.liveReadActsForOwner?.() ?? true) ||
        !ztcBotHostMcpEnabled(liveBot.hostMcpServers) ||
        ztcIsHostMcpDisabledForBot(handle.serverId, handle.serverName, liveBot.disabledHostMcpIds)
      ) {
        this.handles.delete(owner.serverName)
        await handle.close()
        return { text: `Host MCP access for "${owner.serverName}" was revoked.`, isError: true }
      }
    }
    return handle.callTool(owner.rawToolName, args, signal)
  }

  async close(): Promise<void> {
    this.disposed = true
    unregisterDirectMcpBridge(this)
    await this.enqueue(() => this.closeAllHandles())
  }
}
