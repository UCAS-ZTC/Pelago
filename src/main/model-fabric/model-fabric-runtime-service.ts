// Lazy Electron-free host coordinator tying provider store, loopback gateway, grants & ledger together.
import type { Bot, BotAgent } from '../../shared/bot-types'
import { isHarnessCompatibleWithProtocol } from '../../shared/model-fabric/model-fabric-harness-capabilities'
import type {
  ModelFabricGatewayStatus,
  ModelFabricSelection
} from '../../shared/model-fabric/model-fabric-schemas'
import {
  clearTrackedModelFabricUsage,
  consumePendingModelFabricUsage,
  trackPendingModelFabricUsage
} from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import {
  isBotRecordEligibleForModelFabric,
  persistModelFabricUsageRecord
} from './model-fabric-usage-costing'
export { isBotRecordEligibleForModelFabric } from './model-fabric-usage-costing'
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
  botId?: string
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
    options: { fetchUpstream?: UpstreamFetchFn } = {}
  ) {
    const fetchUpstream = options.fetchUpstream ?? createGuardedUpstreamFetch()
    this.gateway = new ModelFabricLoopbackGateway(store, {
      fetchUpstream,
      onUsage: (record) => {
        void this.handleUsage(record)
      }
    })
  }

  private bumpEpoch(key: string): void {
    this.revokeEpochs.set(key, (this.revokeEpochs.get(key) ?? 0) + 1)
  }

  private epochOf(key: string): number {
    return this.revokeEpochs.get(key) ?? 0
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
    agent: BotAgent
    selection: ModelFabricSelection
    spawnToken?: string
    fence?: number
    routingSource?: string
  }): Promise<SessionModelFabricLaunchEnv> {
    const sessKey = `s:${params.sessionId}`
    const botKey = params.botId ? `b:${params.botId}` : null
    const provKey = `p:${params.selection.providerId}`
    const snapSess = this.epochOf(sessKey)
    const snapBot = botKey ? this.epochOf(botKey) : 0
    const snapProv = this.epochOf(provKey)
    const isStale = () =>
      this.epochOf(sessKey) !== snapSess ||
      (botKey !== null && this.epochOf(botKey) !== snapBot) ||
      this.epochOf(provKey) !== snapProv

    const provider = await this.store.getProvider(params.selection.providerId)
    if (!provider) {
      throw new Error(`Model Fabric provider "${params.selection.providerId}" was not found.`)
    }
    if (!provider.enabled) {
      throw new Error(`Model Fabric provider "${provider.label}" is disabled.`)
    }
    if (!isHarnessCompatibleWithProtocol(params.agent, provider.protocol)) {
      throw new Error(
        `Harness "${params.agent}" is not compatible with "${provider.protocol}" in v0.1.0 (cross-protocol translation arrives in v0.1.1).`
      )
    }
    if (provider.authHeaderMode !== 'none') {
      const keys = await this.store.resolveActiveKeySecrets(provider.id)
      if (keys.length === 0) {
        throw new Error(`Model Fabric provider "${provider.label}" has no active API keys.`)
      }
    }
    if (isStale()) {
      throw new Error('Model Fabric session launch was invalidated by a concurrent update.')
    }

    const prev = this.grantsBySession.get(params.sessionId)
    if (prev) {
      this.grantsBySession.delete(params.sessionId)
      this.gateway.revokeSession(prev.token)
    }
    const modelMeta = provider.models.find(
      (m) => m.id.toLowerCase() === params.selection.modelId.toLowerCase()
    )
    const tier = modelMeta?.tier && modelMeta.tier !== 'excluded' ? modelMeta.tier : undefined

    const grant = await this.gateway.grantSession({
      sessionId: params.sessionId,
      botId: params.botId,
      agent: params.agent,
      providerId: provider.id,
      modelId: params.selection.modelId,
      tier,
      routingSource: params.routingSource ?? 'model-fabric'
    })
    if (isStale()) {
      this.gateway.revokeSession(grant.token)
      throw new Error('Model Fabric session launch was invalidated by a concurrent update.')
    }
    this.grantsBySession.set(params.sessionId, {
      token: grant.token,
      providerId: provider.id,
      botId: params.botId,
      spawnToken: params.spawnToken,
      fence: params.fence
    })

    try {
      return buildHarnessModelFabricEnv({
        agent: params.agent,
        upstreamProtocol: provider.protocol,
        gatewayBaseUrl: grant.baseUrl,
        token: grant.token,
        onRejected: () => this.revokeIfTokenMatches(params.sessionId, grant.token)
      })
    } catch (error) {
      this.revokeIfTokenMatches(params.sessionId, grant.token)
      throw error
    }
  }

  private revokeIfTokenMatches(sessionId: string, token: string): void {
    const cur = this.grantsBySession.get(sessionId)
    if (cur?.token === token) {
      this.grantsBySession.delete(sessionId)
      this.gateway.revokeSession(token)
    }
  }

  revokeSession(sessionId: string): void {
    this.bumpEpoch(`s:${sessionId}`)
    const cur = this.grantsBySession.get(sessionId)
    if (cur) {
      this.grantsBySession.delete(sessionId)
      this.gateway.revokeSession(cur.token)
    }
  }

  revokeSessionBySpawnToken(sessionId: string, spawnToken: string): void {
    const cur = this.grantsBySession.get(sessionId)
    if (cur?.spawnToken === spawnToken) {
      this.grantsBySession.delete(sessionId)
      this.gateway.revokeSession(cur.token)
    }
  }

  revokeSessionByFence(sessionId: string, fence: number): void {
    const cur = this.grantsBySession.get(sessionId)
    if (cur && cur.fence === fence) {
      this.grantsBySession.delete(sessionId)
      this.gateway.revokeSession(cur.token)
    }
  }

  revokeBot(botId: string): void {
    this.bumpEpoch(`b:${botId}`)
    for (const [sessionId, entry] of this.grantsBySession) {
      if (entry.botId === botId) {
        this.grantsBySession.delete(sessionId)
      }
    }
    this.gateway.revokeBot(botId)
  }

  revokeProvider(providerId: string): void {
    this.bumpEpoch(`p:${providerId}`)
    this.gateway.clearProviderCooldowns(providerId)
    for (const [sessionId, entry] of this.grantsBySession) {
      if (entry.providerId === providerId) {
        this.grantsBySession.delete(sessionId)
        this.gateway.revokeSession(entry.token)
      }
    }
  }

  async status(configuredBots: readonly Bot[]): Promise<ModelFabricGatewayStatus> {
    const [snapshot, protection] = await Promise.all([
      this.store.listProviders(),
      this.store.protectionStatus()
    ])
    const inUseByProvider = Object.create(null) as Record<string, number>
    let inUseBotCount = 0
    for (const bot of configuredBots) {
      const pid = bot.modelFabric?.providerId
      if (pid) {
        inUseBotCount += 1
        inUseByProvider[pid] = (inUseByProvider[pid] ?? 0) + 1
      }
    }
    return {
      listening: this.gateway.isListening(),
      enabledProviderCount: snapshot.providers.filter((p) => p.enabled).length,
      totalProviderCount: snapshot.providers.length,
      inUseBotCount,
      inUseByProvider: { ...inUseByProvider },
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
  sharedService ??= new ModelFabricRuntimeService(getHostModelFabricProviderStore())
  return sharedService
}

export function setHostModelFabricBotResolver(resolver: (botId: string) => Bot | undefined): void {
  sharedService?.setBotResolver(resolver)
}

export function isSessionModelFabricManaged(sessionId: string): boolean {
  return sharedService?.isSessionManaged(sessionId) === true
}

export function consumeSessionModelFabricMeasuredUsage(sessionId: string): Promise<boolean> {
  return consumePendingModelFabricUsage(sessionId)
}

export function revokeHostModelFabricBotIfActive(botId: string): void {
  sharedService?.revokeBot(botId)
}

export function revokeHostModelFabricIfBotChanged(prev: Bot, next: Bot): void {
  if (
    next.agent !== prev.agent ||
    next.modelFabric?.providerId !== prev.modelFabric?.providerId ||
    next.modelFabric?.modelId !== prev.modelFabric?.modelId
  ) {
    sharedService?.revokeBot(prev.id)
  }
}

export function revokeHostModelFabricSpawnToken(sessionId: string, spawnToken: string): void {
  sharedService?.revokeSessionBySpawnToken(sessionId, spawnToken)
}

export function revokeHostModelFabricSessionFence(sessionId: string, fence: number): void {
  sharedService?.revokeSessionByFence(sessionId, fence)
}

export function closeHostModelFabricService(): void {
  sharedService?.close()
  sharedService = null
}

export async function resolveBotSessionModelFabricEnv(
  bot: Bot | null,
  record: {
    sessionId: string
    provider: string
    options?: { model?: string }
    lease?: { runtimeFence?: number }
  },
  botById: (botId: string) => Bot | undefined,
  spawnToken?: string
): Promise<SessionModelFabricLaunchEnv | null> {
  if (!isBotRecordEligibleForModelFabric(bot, record)) {
    return null
  }
  const svc = getHostModelFabricService()
  svc.setBotResolver(botById)
  return svc.prepareSessionLaunchEnv({
    sessionId: record.sessionId,
    botId: bot.id,
    agent: bot.agent,
    selection: bot.modelFabric,
    spawnToken,
    fence: record.lease?.runtimeFence
  })
}
