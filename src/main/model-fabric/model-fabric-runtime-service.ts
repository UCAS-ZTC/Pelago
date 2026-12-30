// Lazy Electron-free host coordinator tying provider store, loopback gateway, grants & ledger together.
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { Bot, BotAgent } from '../../shared/bot-types'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricGatewayStatus,
  type ModelFabricSelection
} from '../../shared/model-fabric/model-fabric-schemas'
import type { CacheAffinityPersistenceStore } from './model-fabric-cache-affinity'
import { extractGrantPlanLaunchMeta, resolveGatewayGrantPlan } from './model-fabric-gateway-target-resolution'
import { trackInFlightBudgetRequest } from '../bots/pelago-model-routing/pelago-layered-budget'
import { clearTrackedModelFabricUsage, trackPendingModelFabricUsage } from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import { buildModelFabricGatewayStatus } from './model-fabric-gateway-status'
import { persistModelFabricUsageRecord } from './model-fabric-usage-costing'
export { isBotRecordEligibleForModelFabric, resolveEffectiveRecordModelFabric, type ModelFabricSessionRecordRef } from './model-fabric-usage-costing'
import { assertHarnessSupportsManagedProtocol, buildHarnessModelFabricEnv, type SessionModelFabricLaunchEnv } from './model-fabric-harness-env'
export type { SessionModelFabricLaunchEnv } from './model-fabric-harness-env'
import { completeIrInProcess, streamIrInProcess, type GatewayInflightMeta, type ModelFabricInProcessRequestMeta, type ModelFabricInProcessStreamResult } from './model-fabric-inprocess-dispatch'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import { ModelFabricLoopbackGateway, type ModelFabricUsageRecord } from './model-fabric-loopback-gateway'
import { createGuardedUpstreamFetch, type UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ModelFabricProviderStore } from './model-fabric-provider-store'
import { buildLaunchEpochKeys, SessionGrantRegistry, type ActiveSessionGrant } from './model-fabric-session-grants'

export class ModelFabricRuntimeService {
  readonly gateway: ModelFabricLoopbackGateway
  private readonly grants = new SessionGrantRegistry()
  private readonly inFlightBudgetReleasers = new Set<() => void>()
  private botResolver: ((botId: string) => Bot | undefined) | null = null
  private budgetLockChecker: ((botId?: string) => Promise<string | null>) | null = null
  private readonly persistNonBotUsage: boolean
  private closed = false

  constructor(
    readonly store: ModelFabricProviderStore,
    options: {
      fetchUpstream?: UpstreamFetchFn
      affinityStore?: CacheAffinityPersistenceStore | null
      persistNonBotUsage?: boolean
    } = {}
  ) {
    this.persistNonBotUsage = options.persistNonBotUsage === true
    this.gateway = new ModelFabricLoopbackGateway(store, {
      fetchUpstream: options.fetchUpstream ?? createGuardedUpstreamFetch(),
      affinityStore: options.affinityStore ?? null,
      onUsage: (record) => void this.handleUsage(record),
      checkBudgetLock: (botId) => this.checkBudgetLock(botId)
    })
    if (
      options.affinityStore?.loadActiveAsync &&
      (options.affinityStore.shouldEagerHydrate?.() ?? true)
    ) {
      void this.hydrateCacheAffinity()
    }
  }

  /** Non-blocking background hydration of persisted prompt-cache affinity entries via DB worker. */
  hydrateCacheAffinity = (now?: number): Promise<void> =>
    this.gateway.inProcessDeps().affinity.hydrateAsync(now)

  setBotResolver = (resolver: (botId: string) => Bot | undefined): void => {
    this.botResolver = resolver
  }

  setBudgetLockChecker = (checker: (botId?: string) => Promise<string | null>): void => {
    this.budgetLockChecker = checker
  }

  private checkBudgetLock = async (botId?: string): Promise<string | null> =>
    this.budgetLockChecker ? this.budgetLockChecker(botId) : null

  isSessionManaged = (sessionId: string): boolean => this.grants.has(sessionId)
  runningSelections = () => this.grants.selections()

  /** Grants a fresh ephemeral token for `sessionId` and returns per-child loopback env variables. */
  async prepareSessionLaunchEnv(params: {
    sessionId: string
    botId?: string
    explicit?: true
    agent: BotAgent
    selection: ModelFabricSelection
    spawnToken?: string
    fence?: number
    tier?: PelagoRoutableTier
    routingSource?: string
    taskKind?: string
    routingReason?: string
    escalatedFromTier?: PelagoRoutableTier
  }): Promise<SessionModelFabricLaunchEnv> {
    const assertOpen = () => {
      if (this.closed) {
        throw new Error('Model Routing Center service is closed.')
      }
    }
    assertOpen()
    if (params.agent === 'pelago-direct') {
      throw new Error('Pelago Direct runs in-process via streamIr and requires no loopback env.')
    }
    const entryEpochs = this.grants.snapshotEpochs()
    const epochKeys = buildLaunchEpochKeys(params)
    const assertFresh = () => {
      assertOpen()
      this.grants.assertEpochsFresh(epochKeys, entryEpochs)
    }

    const plan = await resolveGatewayGrantPlan(this.store, params.selection)
    if (plan.kind === 'error') {
      throw new Error(plan.message)
    }
    const { primaryTarget, memberProviderIds, tier } = extractGrantPlanLaunchMeta(plan)
    if (memberProviderIds) {
      epochKeys.push(...[...memberProviderIds].map((pid) => `p:${pid}`))
    }
    assertHarnessSupportsManagedProtocol(params.agent, primaryTarget.provider.protocol)
    assertFresh()
    this.revokeSessionWhere(params.sessionId, () => true)

    const grant = await this.gateway.grantSession({
      sessionId: params.sessionId,
      botId: params.botId,
      agent: params.agent,
      providerId: params.selection.providerId,
      modelId: params.selection.modelId,
      tier: params.tier ?? tier,
      routingSource: params.routingSource ?? 'model-fabric',
      ...(params.taskKind ? { taskKind: params.taskKind } : {}),
      ...(params.routingReason ? { routingReason: params.routingReason } : {}),
      ...(params.escalatedFromTier ? { escalatedFromTier: params.escalatedFromTier } : {})
    })
    try {
      assertFresh()
    } catch (error) {
      this.gateway.revokeSession(grant.token)
      throw error
    }
    this.grants.set(params.sessionId, {
      token: grant.token,
      providerId: params.selection.providerId,
      modelId: params.selection.modelId,
      ...(memberProviderIds ? { memberProviderIds } : {}),
      botId: params.botId,
      ...(params.explicit ? { explicit: true } : {}),
      spawnToken: params.spawnToken,
      fence: params.fence
    })

    try {
      return buildHarnessModelFabricEnv({
        agent: params.agent,
        upstreamProtocol: primaryTarget.provider.protocol,
        gatewayBaseUrl: grant.baseUrl,
        token: grant.token,
        providerId: params.selection.providerId,
        modelId: params.selection.modelId,
        onRejected: () => this.revokeIfTokenMatches(params.sessionId, grant.token)
      })
    } catch (error) {
      this.revokeIfTokenMatches(params.sessionId, grant.token)
      throw error
    }
  }

  private revokeSessionWhere(sessionId: string, pred: (c: ActiveSessionGrant) => boolean): void {
    const token = this.grants.deleteWhere(sessionId, pred)
    if (token) {
      this.gateway.revokeSession(token)
    }
  }
  private revokeIfTokenMatches = (sid: string, token: string): void =>
    this.revokeSessionWhere(sid, (cur) => cur.token === token)
  revokeSession = (sid: string): void => {
    this.grants.bumpEpoch(`s:${sid}`)
    this.revokeSessionWhere(sid, () => true)
    this.gateway.abortInProcessWhere((m) => m.sessionId === sid, 'Session revoked.', sid, false)
  }
  revokeSessionBySpawnToken = (sid: string, tok: string): void =>
    this.revokeSessionWhere(sid, (cur) => cur.spawnToken === tok)
  revokeSessionByFence = (sid: string, fence: number): void => {
    this.revokeSessionWhere(sid, (cur) => cur.fence === fence)
    const match = (m: GatewayInflightMeta) =>
      m.sessionId === sid && (m.fence === undefined || m.fence === fence)
    this.gateway.abortInProcessWhere(match, 'Session fence changed.', undefined, false)
  }
  revokeBot = (botId: string, inheritedOnly = false): void => {
    const match = (e: { botId?: string; explicit?: boolean }) =>
      e.botId === botId && (!inheritedOnly || !e.explicit)
    this.bumpAndRevoke(`b:${botId}`, match, inheritedOnly ? match : undefined)
    if (!inheritedOnly) {
      this.gateway.revokeBot(botId)
    }
  }
  private bumpAndRevoke(
    key: string,
    pred: (e: ActiveSessionGrant) => boolean,
    inprocPred?: (m: GatewayInflightMeta) => boolean
  ): void {
    for (const token of this.grants.bumpAndCollect(key, pred)) {
      this.gateway.revokeSession(token)
    }
    if (inprocPred) {
      this.gateway.abortInProcessWhere(inprocPred, 'Model Routing Center route updated.')
    }
  }
  revokeProvider = (pid: string): void => {
    this.gateway.clearProviderCooldowns(pid)
    this.gateway.invalidateProviderAffinity(pid)
    const match = (e: { providerId?: string; memberProviderIds?: ReadonlySet<string> }) =>
      e.providerId === pid || Boolean(e.memberProviderIds?.has(pid))
    this.bumpAndRevoke(`p:${pid}`, match, match)
  }
  revokeRouteGroup = (gid: string): void => {
    this.gateway.invalidateRouteGroupAffinity(gid)
    const match = (e: { providerId?: string; modelId?: string }) =>
      e.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID && e.modelId === gid
    this.bumpAndRevoke(`g:${gid}`, match, match)
  }
  private assertBudgetUnlocked = async (botId?: string): Promise<void> => {
    const lockReason = await this.checkBudgetLock(botId)
    if (lockReason) {
      throw new Error(`Pelago budget hard cap reached: ${lockReason}`)
    }
  }
  streamIr = async (
    m: ModelFabricInProcessRequestMeta,
    ir: ModelFabricIrRequest
  ): Promise<ModelFabricInProcessStreamResult> => {
    await this.assertBudgetUnlocked(m.botId)
    const release = trackInFlightBudgetRequest(m.botId)
    let released = false
    let started = false
    const releaseInFlight = (): void => {
      if (released) { return }
      released = true
      this.inFlightBudgetReleasers.delete(releaseInFlight)
      m.signal?.removeEventListener('abort', releaseInFlight)
      release()
    }
    this.inFlightBudgetReleasers.add(releaseInFlight)
    let res: Awaited<ReturnType<typeof streamIrInProcess>>
    try {
      res = await streamIrInProcess(this.gateway.inProcessDeps(), m, ir)
    } catch (err) {
      releaseInFlight()
      throw err
    }
    if (m.signal?.aborted) {
      releaseInFlight()
    } else {
      m.signal?.addEventListener('abort', releaseInFlight, { once: true })
    }
    const inner = (async function* () {
      try {
        yield* res.events
      } finally {
        releaseInFlight()
      }
    })()
    const settle = <R>(run: () => R): R => {
      if (!started) {
        releaseInFlight()
      }
      return run()
    }
    const events: typeof res.events = {
      [Symbol.asyncIterator]() { return this },
      async [Symbol.asyncDispose]() { await this.return(undefined) },
      next(...args) { started = true; return inner.next(...args) },
      return: (v) => settle(() => (started ? inner : res.events).return(v)),
      throw: (e) => settle(() => (started ? inner : res.events).throw(e))
    }
    return { ...res, events, abort: (reason?: unknown) => { res.abort?.(reason); releaseInFlight() } }
  }
  completeIrText = async (m: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) => {
    await this.assertBudgetUnlocked(m.botId)
    const release = trackInFlightBudgetRequest(m.botId)
    try {
      return await completeIrInProcess(this.gateway.inProcessDeps(), m, ir)
    } finally {
      release()
    }
  }

  async status(configuredBots: readonly Bot[]): Promise<ModelFabricGatewayStatus> {
    const [snapshot, protection] = await Promise.all([this.store.listProviders(), this.store.protectionStatus()])
    return buildModelFabricGatewayStatus(this.gateway.isListening(), snapshot, configuredBots, protection)
  }

  close = (): void => {
    this.closed = true
    for (const release of this.inFlightBudgetReleasers) { release() }
    this.inFlightBudgetReleasers.clear()
    this.grants.clear()
    clearTrackedModelFabricUsage()
    this.gateway.close()
  }

  private handleUsage = (record: ModelFabricUsageRecord): Promise<boolean> =>
    trackPendingModelFabricUsage(
      record.sessionId,
      persistModelFabricUsageRecord(this.store, this.botResolver, record, this.persistNonBotUsage)
    )
}

export {
  closeHostModelFabricService,
  consumeSessionModelFabricMeasuredUsage,
  getHostModelFabricService,
  isSessionModelFabricManaged,
  resolveBotSessionModelFabricEnv,
  revokeHostModelFabricBotIfActive,
  revokeHostModelFabricIfBotChanged,
  revokeHostModelFabricSessionFence,
  revokeHostModelFabricSpawnToken,
  setHostModelFabricBotResolver,
  setHostModelFabricBudgetLockChecker
} from './model-fabric-host-singleton'
