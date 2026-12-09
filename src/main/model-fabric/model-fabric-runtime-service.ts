// Lazy Electron-free host coordinator tying provider store, loopback gateway, grants & ledger together.
import type { Bot, BotAgent } from '../../shared/bot-types'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricGatewayStatus,
  type ModelFabricSelection
} from '../../shared/model-fabric/model-fabric-schemas'
import { createLazyCacheAffinityStore } from '../bots/pelago-model-routing/pelago-model-cache-affinity-store'
import { getHostModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import type { CacheAffinityPersistenceStore } from './model-fabric-cache-affinity'
import {
  extractGrantPlanLaunchMeta,
  resolveGatewayGrantPlan
} from './model-fabric-gateway-target-resolution'
import {
  clearTrackedModelFabricUsage,
  consumePendingModelFabricUsage,
  trackPendingModelFabricUsage
} from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import {
  buildModelFabricGatewayStatus,
  didBotModelFabricBindingChange
} from './model-fabric-gateway-status'
import {
  persistModelFabricUsageRecord,
  resolveEffectiveRecordModelFabric,
  type ModelFabricSessionRecordRef
} from './model-fabric-usage-costing'
export {
  isBotRecordEligibleForModelFabric,
  resolveEffectiveRecordModelFabric
} from './model-fabric-usage-costing'
import {
  assertHarnessSupportsManagedProtocol,
  buildHarnessModelFabricEnv,
  type SessionModelFabricLaunchEnv
} from './model-fabric-harness-env'
import {
  completeIrInProcess,
  streamIrInProcess,
  type GatewayInflightMeta,
  type ModelFabricInProcessRequestMeta
} from './model-fabric-inprocess-dispatch'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import {
  ModelFabricLoopbackGateway,
  type ModelFabricUsageRecord
} from './model-fabric-loopback-gateway'
import { createGuardedUpstreamFetch, type UpstreamFetchFn } from './model-fabric-pinned-fetch'
import {
  getHostModelFabricProviderStore,
  type ModelFabricProviderStore
} from './model-fabric-provider-store'
import {
  buildLaunchEpochKeys,
  SessionGrantRegistry,
  type ActiveSessionGrant
} from './model-fabric-session-grants'

export class ModelFabricRuntimeService {
  readonly gateway: ModelFabricLoopbackGateway
  private readonly grants = new SessionGrantRegistry()
  private botResolver: ((botId: string) => Bot | undefined) | null = null
  private closed = false

  constructor(
    readonly store: ModelFabricProviderStore,
    options: {
      fetchUpstream?: UpstreamFetchFn
      affinityStore?: CacheAffinityPersistenceStore | null
    } = {}
  ) {
    this.gateway = new ModelFabricLoopbackGateway(store, {
      fetchUpstream: options.fetchUpstream ?? createGuardedUpstreamFetch(),
      affinityStore: options.affinityStore ?? null,
      onUsage: (record) => void this.handleUsage(record)
    })
  }

  setBotResolver = (resolver: (botId: string) => Bot | undefined): void => {
    this.botResolver = resolver
  }

  isSessionManaged = (sessionId: string): boolean => this.grants.has(sessionId)

  /** Grants a fresh ephemeral token for `sessionId` and returns per-child loopback env variables. */
  async prepareSessionLaunchEnv(params: {
    sessionId: string
    botId?: string
    explicit?: true
    agent: BotAgent
    selection: ModelFabricSelection
    spawnToken?: string
    fence?: number
    routingSource?: string
  }): Promise<SessionModelFabricLaunchEnv> {
    const assertOpen = () => {
      if (this.closed) {
        throw new Error('Model Fabric service is closed.')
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
      tier,
      routingSource: params.routingSource ?? 'model-fabric'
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
      this.gateway.abortInProcessWhere(inprocPred, 'Model Fabric route updated.')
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
  streamIr = (m: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) =>
    streamIrInProcess(this.gateway.inProcessDeps(), m, ir)
  completeIrText = (m: ModelFabricInProcessRequestMeta, ir: ModelFabricIrRequest) =>
    completeIrInProcess(this.gateway.inProcessDeps(), m, ir)

  async status(configuredBots: readonly Bot[]): Promise<ModelFabricGatewayStatus> {
    const [snapshot, protection] = await Promise.all([
      this.store.listProviders(),
      this.store.protectionStatus()
    ])
    return buildModelFabricGatewayStatus(
      this.gateway.isListening(),
      snapshot,
      configuredBots,
      protection
    )
  }

  close = (): void => {
    this.closed = true
    this.grants.clear()
    clearTrackedModelFabricUsage()
    this.gateway.close()
  }

  private handleUsage = (record: ModelFabricUsageRecord): Promise<boolean> =>
    trackPendingModelFabricUsage(
      record.sessionId,
      persistModelFabricUsageRecord(this.store, this.botResolver, record)
    )
}

let sharedService: ModelFabricRuntimeService | null = null
let registeredBotResolver: ((botId: string) => Bot | undefined) | null = null

export function getHostModelFabricService(): ModelFabricRuntimeService {
  const svc = (sharedService ??= new ModelFabricRuntimeService(getHostModelFabricProviderStore(), {
    affinityStore: createLazyCacheAffinityStore(() =>
      getHostModelLedgerStore().getCacheAffinityStore()
    )
  }))
  if (registeredBotResolver) {
    svc.setBotResolver(registeredBotResolver)
  }
  return svc
}

export const setHostModelFabricBotResolver = (r: (botId: string) => Bot | undefined): void => {
  registeredBotResolver = r
  sharedService?.setBotResolver(r)
}
export const isSessionModelFabricManaged = (sid: string): boolean =>
  sharedService?.isSessionManaged(sid) === true
export const consumeSessionModelFabricMeasuredUsage = consumePendingModelFabricUsage
export const revokeHostModelFabricBotIfActive = (botId: string): void =>
  sharedService?.revokeBot(botId)
export const revokeHostModelFabricSpawnToken = (sid: string, tok: string): void =>
  sharedService?.revokeSessionBySpawnToken(sid, tok)
export const revokeHostModelFabricSessionFence = (sid: string, fence: number): void =>
  sharedService?.revokeSessionByFence(sid, fence)
export const revokeHostModelFabricIfBotChanged = (prev: Bot, next: Bot): void => {
  if (didBotModelFabricBindingChange(prev, next)) {
    sharedService?.revokeBot(prev.id, true)
  }
}
export const closeHostModelFabricService = (): void => {
  sharedService?.close()
  sharedService = null
}

export function resolveBotSessionModelFabricEnv(
  bot: Bot | null,
  record: ModelFabricSessionRecordRef,
  botById: (botId: string) => Bot | undefined,
  spawnToken?: string
): Promise<SessionModelFabricLaunchEnv | null> {
  const eff = resolveEffectiveRecordModelFabric(bot, record)
  if (!eff || eff.agent === 'pelago-direct') {
    return Promise.resolve(null)
  }
  const svc = getHostModelFabricService()
  svc.setBotResolver(botById)
  const { sessionId, lease } = record
  return svc.prepareSessionLaunchEnv({
    sessionId,
    agent: eff.agent,
    selection: eff.selection,
    spawnToken,
    fence: lease?.runtimeFence,
    ...(eff.botId ? { botId: eff.botId } : {}),
    ...(eff.explicit ? { explicit: true } : {})
  })
}
