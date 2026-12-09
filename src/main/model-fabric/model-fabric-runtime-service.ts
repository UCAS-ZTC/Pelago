// Lazy Electron-free host coordinator tying provider store, loopback gateway, grants & ledger together.
import type { Bot, BotAgent } from '../../shared/bot-types'
import {
  getHarnessByokCapability,
  isHarnessCompatibleWithProtocol
} from '../../shared/model-fabric/model-fabric-harness-capabilities'
import {
  isRouteGroupSelection,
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
  countBotsUsingModelFabric,
  persistModelFabricUsageRecord,
  resolveEffectiveRecordModelFabric,
  type ModelFabricSessionRecordRef
} from './model-fabric-usage-costing'
export {
  isBotRecordEligibleForModelFabric,
  resolveEffectiveRecordModelFabric
} from './model-fabric-usage-costing'
import {
  buildHarnessModelFabricEnv,
  type SessionModelFabricLaunchEnv
} from './model-fabric-harness-env'
import {
  ModelFabricLoopbackGateway,
  type ModelFabricUsageRecord
} from './model-fabric-loopback-gateway'
import { createGuardedUpstreamFetch, type UpstreamFetchFn } from './model-fabric-pinned-fetch'
import {
  getHostModelFabricProviderStore,
  type ModelFabricProviderStore
} from './model-fabric-provider-store'

type ActiveSessionGrant = {
  token: string
  providerId: string
  modelId: string
  memberProviderIds?: ReadonlySet<string>
  botId?: string
  explicit?: true
  spawnToken?: string
  fence?: number
}

export class ModelFabricRuntimeService {
  readonly gateway: ModelFabricLoopbackGateway
  private readonly grantsBySession = new Map<string, ActiveSessionGrant>()
  private readonly revokeEpochs = new Map<string, number>()
  private botResolver: ((botId: string) => Bot | undefined) | null = null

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

  private bumpEpoch(key: string): void {
    this.revokeEpochs.set(key, (this.revokeEpochs.get(key) ?? 0) + 1)
  }

  setBotResolver(resolver: (botId: string) => Bot | undefined): void {
    this.botResolver = resolver
  }

  isSessionManaged(sessionId: string): boolean {
    return this.grantsBySession.has(sessionId)
  }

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
    const entryEpochs = new Map(this.revokeEpochs)
    const epochKeys = [
      `s:${params.sessionId}`,
      ...(params.botId ? [`b:${params.botId}`] : []),
      isRouteGroupSelection(params.selection)
        ? `g:${params.selection.modelId}`
        : `p:${params.selection.providerId}`
    ]
    const assertFresh = () => {
      if (epochKeys.some((k) => (this.revokeEpochs.get(k) ?? 0) !== (entryEpochs.get(k) ?? 0))) {
        throw new Error('Model Fabric session launch was invalidated by a concurrent update.')
      }
    }

    const plan = await resolveGatewayGrantPlan(this.store, params.selection)
    if (plan.kind === 'error') {
      throw new Error(plan.message)
    }
    const { primaryTarget, memberProviderIds, tier } = extractGrantPlanLaunchMeta(plan)
    if (memberProviderIds) {
      epochKeys.push(...[...memberProviderIds].map((pid) => `p:${pid}`))
    }
    const cap = getHarnessByokCapability(params.agent)
    if (
      cap.byokMode !== 'managed' ||
      !isHarnessCompatibleWithProtocol(params.agent, primaryTarget.provider.protocol)
    ) {
      const msg = `Harness "${params.agent}" is native-only or does not support upstream protocol "${primaryTarget.provider.protocol}".`
      throw new Error(msg)
    }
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
    this.grantsBySession.set(params.sessionId, {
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

  private revokeSessionWhere(
    sessionId: string,
    predicate: (cur: ActiveSessionGrant) => boolean
  ): void {
    const cur = this.grantsBySession.get(sessionId)
    if (cur && predicate(cur)) {
      this.grantsBySession.delete(sessionId)
      this.gateway.revokeSession(cur.token)
    }
  }

  private revokeIfTokenMatches(sessionId: string, token: string): void {
    this.revokeSessionWhere(sessionId, (cur) => cur.token === token)
  }

  revokeSession(sessionId: string): void {
    this.bumpEpoch(`s:${sessionId}`)
    this.revokeSessionWhere(sessionId, () => true)
  }

  revokeSessionBySpawnToken(sessionId: string, spawnToken: string): void {
    this.revokeSessionWhere(sessionId, (cur) => cur.spawnToken === spawnToken)
  }

  revokeSessionByFence(sessionId: string, fence: number): void {
    this.revokeSessionWhere(sessionId, (cur) => cur.fence === fence)
  }

  revokeBot(botId: string, inheritedOnly = false): void {
    this.bumpAndRevoke(`b:${botId}`, (e) => e.botId === botId && (!inheritedOnly || !e.explicit))
    if (!inheritedOnly) {
      this.gateway.revokeBot(botId)
    }
  }

  private bumpAndRevoke(key: string, pred: (e: ActiveSessionGrant) => boolean): void {
    this.bumpEpoch(key)
    for (const [sessionId, entry] of this.grantsBySession) {
      if (pred(entry)) {
        this.grantsBySession.delete(sessionId)
        this.gateway.revokeSession(entry.token)
      }
    }
  }

  revokeProvider(providerId: string): void {
    this.gateway.clearProviderCooldowns(providerId)
    this.gateway.invalidateProviderAffinity(providerId)
    this.bumpAndRevoke(
      `p:${providerId}`,
      (e) => e.providerId === providerId || Boolean(e.memberProviderIds?.has(providerId))
    )
  }

  revokeRouteGroup(groupId: string): void {
    this.gateway.invalidateRouteGroupAffinity(groupId)
    this.bumpAndRevoke(
      `g:${groupId}`,
      (e) => e.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID && e.modelId === groupId
    )
  }

  async status(configuredBots: readonly Bot[]): Promise<ModelFabricGatewayStatus> {
    const [snapshot, protection] = await Promise.all([
      this.store.listProviders(),
      this.store.protectionStatus()
    ])
    return {
      listening: this.gateway.isListening(),
      enabledProviderCount: snapshot.providers.filter((p) => p.enabled).length,
      totalProviderCount: snapshot.providers.length,
      ...countBotsUsingModelFabric(configuredBots, snapshot.routeGroups),
      recoveredFromBackup: snapshot.recoveredFromBackup,
      ...(snapshot.recoveryReason ? { recoveryReason: snapshot.recoveryReason } : {}),
      keyVaultProtection: protection
    }
  }

  close(): void {
    this.grantsBySession.clear()
    this.revokeEpochs.clear()
    clearTrackedModelFabricUsage()
    this.gateway.close()
  }

  private handleUsage(record: ModelFabricUsageRecord): Promise<boolean> {
    return trackPendingModelFabricUsage(
      record.sessionId,
      persistModelFabricUsageRecord(this.store, this.botResolver, record)
    )
  }
}

let sharedService: ModelFabricRuntimeService | null = null

export function getHostModelFabricService(): ModelFabricRuntimeService {
  sharedService ??= new ModelFabricRuntimeService(getHostModelFabricProviderStore(), {
    affinityStore: createLazyCacheAffinityStore(() =>
      getHostModelLedgerStore().getCacheAffinityStore()
    )
  })
  return sharedService
}

export const setHostModelFabricBotResolver = (resolver: (botId: string) => Bot | undefined): void =>
  sharedService?.setBotResolver(resolver)
export const isSessionModelFabricManaged = (sessionId: string): boolean =>
  sharedService?.isSessionManaged(sessionId) === true
export const consumeSessionModelFabricMeasuredUsage = (sessionId: string): Promise<boolean> =>
  consumePendingModelFabricUsage(sessionId)
export const revokeHostModelFabricBotIfActive = (botId: string): void =>
  sharedService?.revokeBot(botId)
export const revokeHostModelFabricSpawnToken = (sessionId: string, spawnToken: string): void =>
  sharedService?.revokeSessionBySpawnToken(sessionId, spawnToken)
export const revokeHostModelFabricSessionFence = (sessionId: string, fence: number): void =>
  sharedService?.revokeSessionByFence(sessionId, fence)

export function revokeHostModelFabricIfBotChanged(prev: Bot, next: Bot): void {
  if (
    next.agent !== prev.agent ||
    next.modelFabric?.providerId !== prev.modelFabric?.providerId ||
    next.modelFabric?.modelId !== prev.modelFabric?.modelId
  ) {
    sharedService?.revokeBot(prev.id, true)
  }
}

export function closeHostModelFabricService(): void {
  sharedService?.close()
  sharedService = null
}

export function resolveBotSessionModelFabricEnv(
  bot: Bot | null,
  record: ModelFabricSessionRecordRef,
  botById: (botId: string) => Bot | undefined,
  spawnToken?: string
): Promise<SessionModelFabricLaunchEnv | null> {
  const effective = resolveEffectiveRecordModelFabric(bot, record)
  if (!effective) {
    return Promise.resolve(null)
  }
  const svc = getHostModelFabricService()
  svc.setBotResolver(botById)
  return svc.prepareSessionLaunchEnv({
    sessionId: record.sessionId,
    ...(effective.botId ? { botId: effective.botId } : {}),
    ...(effective.explicit ? { explicit: true } : {}),
    agent: effective.agent,
    selection: effective.selection,
    spawnToken,
    fence: record.lease?.runtimeFence
  })
}
