// Session-scoped zero-idle Host + Bot-private MCP bridge for Pelago Direct (serialized, live revocation, 5m idle reap).
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type {
  AgentSessionMcpOperation,
  AgentSessionMcpResult
} from '../../shared/agent-session/options/protocol/agent-session-mcp'
import type { BotToolServer } from '../../shared/bot-tools'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { PelagoCredentialVaultStore } from '../bots/pelago-vault/pelago-credential-vault-store'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import type { PelagoDirectMcpServerHandle } from './pelago-direct-mcp-client'
import {
  buildDirectMcpTurnCatalog,
  defaultLoadDirectMcpLaunchServers,
  rebuildDirectMcpServerToolOwners,
  registerDirectMcpBridge,
  unregisterDirectMcpBridge,
  type PelagoDirectMcpLaunchSnapshot,
  type PelagoDirectMcpTurnSnapshot
} from './pelago-direct-mcp-registry'
import {
  buildDirectMcpStatusResult,
  closeVaultBoundDirectMcpHandles,
  connectDirectMcpServerBatch,
  isDirectMcpBotAccessDenied,
  isDirectMcpHandleRevoked,
  pruneStaleDirectMcpHandles
} from './pelago-direct-mcp-status'
import {
  computeLiveBotVaultScope,
  serializeVaultCallerScopeKey,
  verifyLiveMcpVaultBindings
} from './pelago-direct-mcp-vault-scope'

export {
  invalidatePelagoDirectMcpForBot,
  invalidatePelagoDirectMcpForVaultBindings,
  type PelagoDirectMcpLaunchSnapshot,
  type PelagoDirectMcpTurnSnapshot
} from './pelago-direct-mcp-registry'

const IDLE_CLOSE_MS = 5 * 60_000

export type PelagoDirectMcpBridgeDeps = {
  loadLaunchServers?: (args: {
    bot: Bot | null
    worktreeId: string | null
  }) => Promise<PelagoDirectMcpLaunchSnapshot>
  createTransport?: (server: BotToolServer) => Promise<Transport>
  vaultStore?: PelagoCredentialVaultStore
  idleCloseMs?: number
  initialBotId?: string | null
}

export type DirectMcpSessionContext = {
  bot: Bot | null
  readBot?: () => Bot | null
  actsForOwner?: boolean
  readActsForOwner?: () => boolean
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  worktreeId: string | null
  readOnlyMode: ReadOnlySessionMode | null
  vaultSecrets?: readonly string[]
  signal?: AbortSignal
}

const emptySnap = (): PelagoDirectMcpTurnSnapshot => ({
  tools: [],
  metaByName: new Map(),
  failedServers: [],
  extraSecrets: []
})

/** Manages authorized Host & Bot-private MCP connections for one Pelago Direct session with zero idle overhead. */
export class PelagoDirectMcpBridge {
  private readonly handles = new Map<string, PelagoDirectMcpServerHandle>()
  private readonly lastFailedErrors = new Map<string, string>()
  private readonly toolOwners = new Map<string, { serverName: string; rawToolName: string }>()
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private activeTurns = 0
  private activeCalls = 0
  private opChain: Promise<void> = Promise.resolve()
  private liveReadBot: (() => Bot | null) | null = null
  private liveReadActsForOwner: (() => boolean) | null = null
  private liveListDepartments: (() => Promise<readonly PelagoDepartmentRecord[]>) | null = null
  private _boundBotId: string | null = null

  constructor(private readonly deps: PelagoDirectMcpBridgeDeps = {}) {
    this._boundBotId = deps.initialBotId ?? null
    registerDirectMcpBridge(this)
  }

  get boundBotId(): string | null {
    return this._boundBotId
  }
  get activeServerCount(): number {
    return this.handles.size
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) { clearTimeout(this.idleTimer); this.idleTimer = null }
  }

  private scheduleIdleClose(): void {
    this.clearIdleTimer()
    if (this.disposed || this.activeTurns > 0 || this.activeCalls > 0 || this.handles.size === 0) { return }
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      if (this.activeTurns === 0 && this.activeCalls === 0) { void this.enqueue(() => this.closeAllHandles()) }
    }, this.deps.idleCloseMs ?? IDLE_CLOSE_MS)
    this.idleTimer.unref()
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(fn, fn)
    this.opChain = run.then(() => undefined, () => undefined)
    return run
  }

  private async closeAllHandles(): Promise<void> {
    this.clearIdleTimer()
    const current = [...this.handles.values()]
    this.handles.clear()
    this.lastFailedErrors.clear()
    this.toolOwners.clear()
    await Promise.allSettled(current.map((h) => h.close()))
  }

  async closeIdleOrRevokedHandles(): Promise<void> { await this.enqueue(() => this.closeAllHandles()) }
  async closeVaultBoundHandles(): Promise<void> {
    await this.enqueue(() => closeVaultBoundDirectMcpHandles(this.handles, this.toolOwners))
  }

  private async resolveLiveCallerScope(bot: Bot | null, actsForOwner: boolean) {
    const departments = this.liveListDepartments ? await this.liveListDepartments().catch(() => []) : []
    return computeLiveBotVaultScope({
      bot,
      actsForOwner,
      departments,
      allowLocalDesktopOwner: this._boundBotId === null
    })
  }

  /** Must be called in the turn `finally` block paired with `prepareForTurn`. */
  endTurn(): void {
    this.activeTurns = Math.max(0, this.activeTurns - 1)
    if (this.activeTurns === 0) { this.scheduleIdleClose() }
  }

  private bindContext(input: DirectMcpSessionContext, preserveActiveTurnOwner = false): { initialBotId: string | null; hostRevGen: number | undefined } {
    this.liveReadBot = input.readBot ?? (() => input.bot)
    if (!preserveActiveTurnOwner || this.activeTurns === 0 || !this.liveReadActsForOwner) {
      this.liveReadActsForOwner = input.readActsForOwner ?? (() => input.actsForOwner !== false)
    }
    if (input.listDepartments) { this.liveListDepartments = input.listDepartments }
    // Never clear `_boundBotId` back to `null` (deleted bot must fail closed); honor immutable `deps.initialBotId` when set.
    if (this.deps.initialBotId !== undefined) { this._boundBotId = this.deps.initialBotId }
    else if (input.bot?.id) { this._boundBotId = input.bot.id }
    const effectiveBotId = this._boundBotId
    return {
      initialBotId: effectiveBotId,
      hostRevGen: effectiveBotId !== null ? botToolRelay.hostRevocationGeneration(effectiveBotId) : undefined
    }
  }

  /** Resolves authorized Host + Bot-private MCP servers for the upcoming turn and returns their IR tool catalog. */
  async prepareForTurn(input: DirectMcpSessionContext): Promise<PelagoDirectMcpTurnSnapshot> {
    this.activeTurns += 1
    this.clearIdleTimer()
    return this.enqueue(async () => {
      const { initialBotId, hostRevGen } = this.bindContext(input)
      const latestBot = this.liveReadBot?.() ?? input.bot
      const ownerOk = this.liveReadActsForOwner?.() ?? true
      if (this.disposed || input.signal?.aborted || input.readOnlyMode !== null || isDirectMcpBotAccessDenied(initialBotId, latestBot, ownerOk)) {
        await this.closeAllHandles()
        return emptySnap()
      }
      let snapshot: PelagoDirectMcpLaunchSnapshot
      try {
        snapshot = await (this.deps.loadLaunchServers ?? defaultLoadDirectMcpLaunchServers)({ bot: latestBot, worktreeId: input.worktreeId })
      } catch {
        await this.closeAllHandles()
        return emptySnap()
      }
      if (this.disposed || input.signal?.aborted || snapshot.servers.length === 0) {
        await this.closeAllHandles()
        return emptySnap()
      }
      const vaultSecrets = input.vaultSecrets ?? []
      const callerVaultScope = await this.resolveLiveCallerScope(latestBot, ownerOk)
      await pruneStaleDirectMcpHandles(this.handles, snapshot, serializeVaultCallerScopeKey(callerVaultScope))
      const toConnect = snapshot.servers.filter((s) => !this.handles.has(s.name))
      const failedServers = await connectDirectMcpServerBatch({
        servers: toConnect, snapshot, latestBot, initialBotId, hostRevGen, vaultSecrets, callerVaultScope,
        vaultStore: this.deps.vaultStore, signal: input.signal, isDisposed: () => this.disposed,
        readLiveBot: () => this.liveReadBot?.() ?? null, readActsForOwner: () => this.liveReadActsForOwner?.() ?? true,
        handles: this.handles, lastFailedErrors: this.lastFailedErrors, createTransport: this.deps.createTransport
      })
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

  /** Serves `/mcp` tray `status` & `reconnect` operations without waking idle servers unnecessarily. */
  async manageMcp(
    operation: AgentSessionMcpOperation,
    input: DirectMcpSessionContext
  ): Promise<AgentSessionMcpResult> {
    if (operation.action !== 'status' && operation.action !== 'reconnect') {
      return { status: 'unsupported' }
    }
    return this.enqueue(async () => {
      const { initialBotId, hostRevGen } = this.bindContext(input, true)
      const latestBot = this.liveReadBot?.() ?? input.bot
      const ownerOk = this.liveReadActsForOwner?.() ?? true
      if (
        this.disposed ||
        input.readOnlyMode !== null ||
        isDirectMcpBotAccessDenied(initialBotId, latestBot, ownerOk)
      ) {
        await this.closeAllHandles()
        return { status: 'ok', servers: [] }
      }
      const loader = this.deps.loadLaunchServers ?? defaultLoadDirectMcpLaunchServers
      const snapshot = await loader({ bot: latestBot, worktreeId: input.worktreeId })
      if (operation.action === 'reconnect') {
        const target = snapshot.servers.find((s) => s.name === operation.server)
        const existing = this.handles.get(operation.server)
        if (existing) {
          this.handles.delete(operation.server)
          await existing.close()
        }
        for (const [qualified, owner] of this.toolOwners) {
          if (owner.serverName === operation.server) {
            this.toolOwners.delete(qualified)
          }
        }
        this.lastFailedErrors.delete(operation.server)
        if (target) {
          const callerVaultScope = await this.resolveLiveCallerScope(latestBot, ownerOk)
          await connectDirectMcpServerBatch({
            servers: [target], snapshot, latestBot, initialBotId, hostRevGen,
            vaultSecrets: input.vaultSecrets ?? [], callerVaultScope, vaultStore: this.deps.vaultStore,
            signal: input.signal, isDisposed: () => this.disposed,
            readLiveBot: () => this.liveReadBot?.() ?? null, readActsForOwner: () => this.liveReadActsForOwner?.() ?? true,
            handles: this.handles, lastFailedErrors: this.lastFailedErrors, createTransport: this.deps.createTransport
          })
          rebuildDirectMcpServerToolOwners(operation.server, this.handles.get(operation.server), this.toolOwners, input.vaultSecrets ?? [])
          if (this.activeTurns === 0) {
            this.scheduleIdleClose()
          }
        }
      }
      return buildDirectMcpStatusResult({
        snapshot,
        handles: this.handles,
        lastFailedErrors: this.lastFailedErrors
      })
    })
  }

  /** Invokes one exposed MCP tool by its qualified name (`mcp__<server>__<tool>`), enforcing live revocation. */
  async callTool(
    qualifiedName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{ text: string; isError: boolean }> {
    const owner = this.toolOwners.get(qualifiedName)
    if (!owner) { return { text: `Unknown MCP tool "${qualifiedName}".`, isError: true } }
    const handle = this.handles.get(owner.serverName)
    if (!handle || !handle.isAlive()) {
      return { text: `MCP server "${owner.serverName}" is no longer connected.`, isError: true }
    }
    if (
      this._boundBotId !== null &&
      isDirectMcpHandleRevoked({
        boundBotId: this._boundBotId, liveBot: this.liveReadBot?.() ?? null,
        actsForOwner: this.liveReadActsForOwner?.() ?? true, handle
      })
    ) {
      this.handles.delete(owner.serverName)
      await handle.close()
      return { text: `MCP access for "${owner.serverName}" was revoked.`, isError: true }
    }
    if (handle.boundVaultBindings.length > 0) {
      const liveScope = await this.resolveLiveCallerScope(
        this.liveReadBot?.() ?? null, this.liveReadActsForOwner?.() ?? true
      )
      const check = await verifyLiveMcpVaultBindings({
        boundVaultBindings: handle.boundVaultBindings, boundVaultRevision: handle.vaultRevision,
        callerScope: liveScope, serverName: owner.serverName, vaultStore: this.deps.vaultStore
      })
      if (!check.ok || this.handles.get(owner.serverName) !== handle || !handle.isAlive()) {
        if (this.handles.get(owner.serverName) === handle) {
          this.handles.delete(owner.serverName)
        }
        await handle.close()
        return { text: check.ok ? `MCP server "${owner.serverName}" was closed.` : check.reason, isError: true }
      }
    }
    this.activeCalls += 1
    this.clearIdleTimer()
    try { return await handle.callTool(owner.rawToolName, args, signal) }
    finally {
      this.activeCalls = Math.max(0, this.activeCalls - 1)
      if (this.activeTurns === 0 && this.activeCalls === 0) { this.scheduleIdleClose() }
    }
  }

  async close(): Promise<void> {
    this.disposed = true
    unregisterDirectMcpBridge(this)
    await this.enqueue(() => this.closeAllHandles())
  }
}
