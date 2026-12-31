// Session-scoped zero-idle Host + Bot-private MCP bridge for Pelago Direct (serialized, live revocation, 5m idle reap).
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import type {
  AgentSessionMcpOperation,
  AgentSessionMcpResult
} from '../../shared/agent-session/options/protocol/agent-session-mcp'
import type { BotToolServer } from '../../shared/bot-tools'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { PelagoCredentialVaultStore } from '../bots/pelago-vault/pelago-credential-vault-store'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import type { PelagoDirectMcpServerHandle } from './pelago-direct-mcp-client'
import {
  buildDirectMcpTurnCatalog,
  defaultLoadDirectMcpLaunchServers,
  rebuildDirectMcpServerToolOwners,
  registerDirectMcpBridge,
  unregisterDirectMcpBridge,
  type LiveTurn,
  type PelagoDirectMcpLaunchSnapshot,
  type PelagoDirectMcpTurnSnapshot
} from './pelago-direct-mcp-registry'
import {
  buildDirectMcpStatusResult,
  closeVaultBoundDirectMcpHandles,
  isDirectMcpBotAccessDenied,
  pruneStaleDirectMcpHandles
} from './pelago-direct-mcp-status'
import { emptySnap, type DirectMcpSessionContext } from './pelago-direct-mcp-session-context'
import { DirectMcpPresence, type DirectMcpPresencePorts } from './pelago-direct-mcp-presence'
import type { StartInput } from './pelago-direct-mcp-starts'
import { verifyDirectMcpHandleBeforeCall } from './pelago-direct-mcp-call-guard'
import {
  computeLiveBotVaultScope,
  serializeVaultCallerScopeKey
} from './pelago-direct-mcp-vault-scope'

export type { DirectMcpSessionContext } from './pelago-direct-mcp-session-context'
export {
  invalidatePelagoDirectMcpForBot,
  invalidatePelagoDirectMcpForVaultBindings,
  type PelagoDirectMcpLaunchSnapshot,
  type PelagoDirectMcpTurnSnapshot
} from './pelago-direct-mcp-registry'

const IDLE_CLOSE_MS = 5 * 60_000

export type PelagoDirectMcpBridgeDeps = DirectMcpPresencePorts & {
  loadLaunchServers?: (args: {
    bot: Bot | null
    worktreeId: string | null
    sessionId?: string
  }) => Promise<PelagoDirectMcpLaunchSnapshot>
  createTransport?: (server: BotToolServer) => Promise<Transport>
  vaultStore?: PelagoCredentialVaultStore
  idleCloseMs?: number
  initialBotId?: string | null
}

/** Manages authorized Host & Bot-private MCP connections for one Pelago Direct session with zero idle overhead. */
export class PelagoDirectMcpBridge {
  private readonly handles = new Map<string, PelagoDirectMcpServerHandle>()
  private readonly toolOwners = new Map<string, { serverName: string; rawToolName: string }>()
  /** Which servers are there, on their way or missing. */
  readonly presence: DirectMcpPresence
  private turn: { live: LiveTurn; vaultSecrets: readonly string[] } | null = null
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private activeTurns = 0
  private activeCalls = 0
  private opChain: Promise<void> = Promise.resolve()
  private liveReadBot: (() => Bot | null) | null = null
  private liveReadActsForOwner: (() => boolean) | null = null
  private liveListDepartments: (() => Promise<readonly PelagoDepartmentRecord[]>) | null = null
  private _boundBotId: string | null = null
  private liveSessionId: string | undefined = undefined

  constructor(private readonly deps: PelagoDirectMcpBridgeDeps = {}) {
    this._boundBotId = deps.initialBotId ?? null
    this.presence = new DirectMcpPresence(this.handles, (name) => this.joinTurn(name), deps)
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

  /** A server is ready that the running turn did not wait for. */
  private joinTurn(name: string): void {
    if (this.turn) {
      rebuildDirectMcpServerToolOwners(name, this.handles.get(name), this.toolOwners, this.turn.vaultSecrets, this.turn.live)
    }
    this.scheduleIdleClose()
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.opChain.then(fn, fn)
    this.opChain = run.then(() => undefined, () => undefined)
    return run
  }

  private async closeAllHandles(): Promise<void> {
    this.clearIdleTimer()
    this.turn = null
    await this.presence.stop()
    const current = [...this.handles.values()]
    this.handles.clear()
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
    if (this.activeTurns === 0) { this.turn = null; this.scheduleIdleClose() }
  }

  private startInput(
    input: DirectMcpSessionContext,
    now: Pick<StartInput, 'snapshot' | 'latestBot' | 'initialBotId' | 'hostRevGen' | 'callerVaultScope'>
  ): StartInput {
    return {
      ...now, sessionId: input.sessionId, vaultSecrets: input.vaultSecrets ?? [], vaultStore: this.deps.vaultStore,
      isDisposed: () => this.disposed,
      readLiveBot: () => this.liveReadBot?.() ?? null, readActsForOwner: () => this.liveReadActsForOwner?.() ?? true,
      handles: this.handles, lastFailedErrors: this.presence.lastFailedErrors, lastProblems: this.presence.lastProblems,
      createTransport: this.deps.createTransport
    }
  }

  private bindContext(input: DirectMcpSessionContext, preserveActiveTurnOwner = false): { initialBotId: string | null; hostRevGen: number | undefined } {
    this.liveReadBot = input.readBot ?? (() => input.bot)
    if (!preserveActiveTurnOwner || this.activeTurns === 0 || !this.liveReadActsForOwner) {
      this.liveReadActsForOwner = input.readActsForOwner ?? (() => input.actsForOwner !== false)
    }
    if (input.listDepartments) { this.liveListDepartments = input.listDepartments }
    if (input.sessionId) { this.liveSessionId = input.sessionId }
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
      this.turn = null
      const { initialBotId, hostRevGen } = this.bindContext(input)
      const latestBot = this.liveReadBot?.() ?? input.bot
      const ownerOk = this.liveReadActsForOwner?.() ?? true
      if (this.disposed || input.signal?.aborted || input.readOnlyMode !== null || isDirectMcpBotAccessDenied(initialBotId, latestBot, ownerOk)) {
        await this.closeAllHandles()
        return emptySnap()
      }
      let snapshot: PelagoDirectMcpLaunchSnapshot
      try {
        snapshot = await (this.deps.loadLaunchServers ?? defaultLoadDirectMcpLaunchServers)({ bot: latestBot, worktreeId: input.worktreeId, sessionId: input.sessionId })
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
      const start = this.startInput(input, { snapshot, latestBot, initialBotId, hostRevGen, callerVaultScope })
      await this.presence.startForTurn(start, input.signal)
      if (this.disposed || input.signal?.aborted) {
        await this.closeAllHandles()
        return emptySnap()
      }
      const { failed, starting } = this.presence
      const live = buildDirectMcpTurnCatalog(snapshot.servers, this.handles, this.toolOwners, vaultSecrets, failed)
      this.turn = { live, vaultSecrets }
      void this.presence.tellStopped().catch(() => undefined)
      return Object.assign(live, { startingServers: starting })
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
      const snapshot = await loader({ bot: latestBot, worktreeId: input.worktreeId, sessionId: input.sessionId })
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
        this.presence.lastFailedErrors.delete(operation.server)
        if (target) {
          const callerVaultScope = await this.resolveLiveCallerScope(latestBot, ownerOk)
          const start = this.startInput(input, { snapshot, latestBot, initialBotId, hostRevGen, callerVaultScope })
          await this.presence.restart(target, start, input.signal)
          rebuildDirectMcpServerToolOwners(operation.server, this.handles.get(operation.server), this.toolOwners, input.vaultSecrets ?? [], this.turn?.live)
          if (this.activeTurns === 0) {
            this.scheduleIdleClose()
          }
        }
      }
      return buildDirectMcpStatusResult({
        snapshot,
        handles: this.handles,
        lastFailedErrors: this.presence.lastFailedErrors,
        starting: this.presence.starting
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
    const guardError = await verifyDirectMcpHandleBeforeCall({
      serverName: owner.serverName,
      handle,
      handles: this.handles,
      boundBotId: this._boundBotId,
      liveBot: this.liveReadBot?.() ?? null,
      actsForOwner: this.liveReadActsForOwner?.() ?? true,
      liveSessionId: this.liveSessionId,
      vaultStore: this.deps.vaultStore,
      resolveLiveCallerScope: (bot, actsForOwner) => this.resolveLiveCallerScope(bot, actsForOwner)
    })
    if (guardError) {
      return { text: guardError, isError: true }
    }
    this.activeCalls += 1
    this.clearIdleTimer()
    this.presence.noteUse(owner.serverName)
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
