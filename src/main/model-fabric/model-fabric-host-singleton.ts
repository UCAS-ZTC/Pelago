// Process-wide singleton accessors and session env helper for ModelFabricRuntimeService.
import type { Bot } from '../../shared/bot-types'
import { checkBotLayeredBudgetLockReason } from '../bots/pelago-model-routing/pelago-layered-budget'
import {
  getHostModelLedgerRemote,
  getHostModelLedgerStore,
  hasBoundHostModelLedgerWorker
} from '../bots/pelago-model-routing/pelago-model-ledger-store'
import type { CacheAffinityPersistenceStore } from './model-fabric-cache-affinity'
import { consumePendingModelFabricUsage } from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import { readRememberedTurnRouting } from '../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { didBotModelFabricBindingChange } from './model-fabric-gateway-status'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import { getHostModelFabricProviderStore } from './model-fabric-provider-store'
import {
  ModelFabricRuntimeService,
  resolveEffectiveRecordModelFabric,
  type ModelFabricSessionRecordRef,
  type SessionModelFabricLaunchEnv
} from './model-fabric-runtime-service'

let sharedService: ModelFabricRuntimeService | null = null
let registeredBotResolver: ((botId: string) => Bot | undefined) | null = null
let registeredBudgetLockChecker: ((botId?: string) => Promise<string | null>) | null = null

const defaultCompanyBudgetLockChecker = (_botId?: string): Promise<string | null> =>
  checkBotLayeredBudgetLockReason({ bot: null })

export function createHostCacheAffinityStore(): CacheAffinityPersistenceStore {
  return {
    loadActive: (now, limit) => {
      if (hasBoundHostModelLedgerWorker()) {
        // Off-main-thread bots DB worker owns the SQLite file; hydration runs via loadActiveAsync.
        return []
      }
      return getHostModelLedgerStore().getCacheAffinityStore().loadActive(now, limit)
    },
    loadActiveAsync: (now, limit) =>
      getHostModelLedgerRemote().loadCacheAffinityActive(now, limit),
    shouldEagerHydrate: () => hasBoundHostModelLedgerWorker(),
    upsertBatch: (entries) => {
      if (hasBoundHostModelLedgerWorker()) {
        void getHostModelLedgerRemote().upsertCacheAffinityBatch(entries).catch(() => undefined)
        return
      }
      getHostModelLedgerStore().getCacheAffinityStore().upsertBatch(entries)
    },
    deleteScopeKeys: (keys) => {
      if (hasBoundHostModelLedgerWorker()) {
        void getHostModelLedgerRemote().deleteCacheAffinityScopeKeys(keys).catch(() => undefined)
        return
      }
      getHostModelLedgerStore().getCacheAffinityStore().deleteScopeKeys(keys)
    },
    deleteByProvider: (pid) => {
      if (hasBoundHostModelLedgerWorker()) {
        void getHostModelLedgerRemote().deleteCacheAffinityByProvider(pid).catch(() => undefined)
        return
      }
      getHostModelLedgerStore().getCacheAffinityStore().deleteByProvider(pid)
    },
    deleteByKey: (pid, kid) => {
      if (hasBoundHostModelLedgerWorker()) {
        void getHostModelLedgerRemote().deleteCacheAffinityByKey(pid, kid).catch(() => undefined)
        return
      }
      getHostModelLedgerStore().getCacheAffinityStore().deleteByKey(pid, kid)
    },
    deleteByScopePrefix: (prefix) => {
      if (hasBoundHostModelLedgerWorker()) {
        void getHostModelLedgerRemote().deleteCacheAffinityByScopePrefix(prefix).catch(() => undefined)
        return
      }
      getHostModelLedgerStore().getCacheAffinityStore().deleteByScopePrefix(prefix)
    },
    deleteExpired: (now) => {
      if (hasBoundHostModelLedgerWorker()) {
        void getHostModelLedgerRemote().deleteCacheAffinityExpired(now).catch(() => undefined)
        return
      }
      getHostModelLedgerStore().getCacheAffinityStore().deleteExpired(now)
    }
  }
}

export function getHostModelFabricService(): ModelFabricRuntimeService {
  const svc = (sharedService ??= new ModelFabricRuntimeService(getHostModelFabricProviderStore(), {
    affinityStore: createHostCacheAffinityStore(),
    persistNonBotUsage: true
  }))
  if (registeredBotResolver) {
    svc.setBotResolver(registeredBotResolver)
  }
  svc.setBudgetLockChecker(registeredBudgetLockChecker ?? defaultCompanyBudgetLockChecker)
  return svc
}

export function setHostModelFabricBotResolver(r: (botId: string) => Bot | undefined): void {
  registeredBotResolver = r
  sharedService?.setBotResolver(r)
}

export function setHostModelFabricBudgetLockChecker(
  c: (botId?: string) => Promise<string | null>
): void {
  registeredBudgetLockChecker = c
  sharedService?.setBudgetLockChecker(c)
}

export function isSessionModelFabricManaged(sid: string): boolean {
  return sharedService?.isSessionManaged(sid) === true
}
export function consumeSessionModelFabricMeasuredUsage(
  ...args: Parameters<typeof consumePendingModelFabricUsage>
): ReturnType<typeof consumePendingModelFabricUsage> {
  return consumePendingModelFabricUsage(...args)
}
export function revokeHostModelFabricBotIfActive(botId: string): void {
  sharedService?.revokeBot(botId)
}
export function revokeHostModelFabricSpawnToken(sid: string, tok: string): void {
  sharedService?.revokeSessionBySpawnToken(sid, tok)
}
export function revokeHostModelFabricSessionFence(sid: string, fence: number): void {
  sharedService?.revokeSessionByFence(sid, fence)
}

export function revokeHostModelFabricIfBotChanged(prev: Bot, next: Bot): void {
  if (didBotModelFabricBindingChange(prev, next)) {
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
  spawnToken?: string,
  /** Runs instead of the chosen model, which cannot. */
  standIn?: ModelFabricSelectionRef
): Promise<SessionModelFabricLaunchEnv | null> {
  const eff = resolveEffectiveRecordModelFabric(bot, record)
  if (!eff || eff.agent === 'pelago-direct') {
    return Promise.resolve(null)
  }
  const svc = getHostModelFabricService()
  svc.setBotResolver(botById)
  const { sessionId, lease } = record
  const fence = lease?.runtimeFence ?? 0
  const remembered = readRememberedTurnRouting(sessionId, fence, eff.agent)
  return svc.prepareSessionLaunchEnv({
    sessionId,
    agent: eff.agent,
    selection: standIn ?? eff.selection,
    spawnToken,
    fence: lease?.runtimeFence,
    ...(remembered?.tier ? { tier: remembered.tier } : {}),
    ...(remembered?.source ? { routingSource: remembered.source } : {}),
    ...(remembered?.taskKind ? { taskKind: remembered.taskKind } : {}),
    ...(remembered?.reason ? { routingReason: remembered.reason } : {}),
    ...(remembered?.escalatedFromTier ? { escalatedFromTier: remembered.escalatedFromTier } : {}),
    ...(eff.botId ? { botId: eff.botId } : {}),
    ...(eff.explicit ? { explicit: true } : {})
  })
}
