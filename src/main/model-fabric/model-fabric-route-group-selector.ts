// Cross-provider Route Group candidate ordering (`Order`/`Rotate`/`Smart`/`Pace`/`Cheapest`).
import type { BotAgent } from '../../shared/bot-types'
import type { ModelFabricRouteGroup } from '../../shared/model-fabric/model-fabric-routing-schemas'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { lookupBuiltinModelPricing } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoModelClassificationOverride } from '../../shared/ztc-bots/pelago-model-registry-schema'
import { resolveEffectiveModelClassification } from '../bots/pelago-model-routing/pelago-model-budget'
import type { CacheAffinityEntry } from './model-fabric-cache-affinity'
import type { KeyCooldownTracker } from './model-fabric-key-cooldown'
import {
  blockingResetDelayMs,
  canPaceCandidate,
  utilizationOf,
  type KeyHealthTracker
} from './model-fabric-key-health'
import type { ActiveKeySecret } from './model-fabric-provider-store'
import { isLocalModelFabricProvider } from './model-fabric-usage-costing'

export type ResolvedRouteGroupTarget = {
  provider: ModelFabricProvider
  modelId: string
  keys: readonly ActiveKeySecret[]
  primaryKeyId: string
  ready: boolean
  soonestCooldownMs: number
}

const WARM_CACHE_HIT_RATIO = 0.7
const OUTPUT_TO_INPUT_WEIGHT = 0.25

/** Estimates effective USD per 1M prompt-equivalent tokens; local = 0, unpriced unknown cloud = +Infinity. */
export function estimateTargetEffectiveCostPer1M(
  provider: ModelFabricProvider,
  modelId: string,
  isWarmSticky: boolean,
  overrides: readonly PelagoModelClassificationOverride[] = [],
  agent: BotAgent = 'pelago-direct'
): number {
  const defaultLocal = isLocalModelFabricProvider(provider)
  const cls =
    overrides.length > 0
      ? resolveEffectiveModelClassification(
          agent,
          modelId,
          overrides,
          provider.id,
          { billingKind: defaultLocal ? 'local' : 'api' },
          true
        )
      : null
  if (cls ? cls.billingKind === 'local' : defaultLocal) {
    return 0
  }
  const entry = provider.models.find((m) => m.id.toLowerCase() === modelId.toLowerCase())
  const pricing =
    (cls?.pricingSource === 'user' ? cls.pricing : undefined) ??
    entry?.pricing ??
    lookupBuiltinModelPricing('pelago-direct', modelId)
  if (!pricing) {
    return Number.POSITIVE_INFINITY
  }
  const inputRate = pricing.inputPer1MUsd
  const outputRate = pricing.outputPer1MUsd
  const cacheReadRate = pricing.cacheReadPer1MUsd ?? inputRate * 0.2
  const coldWriteMult = provider.protocol === 'anthropic-messages' ? 1.25 : 1
  const effectiveInput = isWarmSticky
    ? inputRate * (1 - WARM_CACHE_HIT_RATIO) + cacheReadRate * WARM_CACHE_HIT_RATIO
    : inputRate * coldWriteMult
  return effectiveInput + outputRate * OUTPUT_TO_INPUT_WEIGHT
}

function summarizeReadiness(
  provider: ModelFabricProvider,
  keys: readonly ActiveKeySecret[],
  cooldowns: KeyCooldownTracker,
  health: KeyHealthTracker,
  strategy: ModelFabricRouteGroup['strategy'],
  stickyKeyId: string | null,
  approxInputTokens: number,
  now: number
): { ready: boolean; soonestCooldownMs: number; primaryKeyId: string } {
  if (provider.authHeaderMode === 'none') {
    const rem = cooldowns.cooldownRemainingMs(provider.id, '__keyless__', now)
    return { ready: rem === 0, soonestCooldownMs: rem, primaryKeyId: '__keyless__' }
  }
  if (keys.length === 0) {
    return { ready: false, soonestCooldownMs: Number.POSITIVE_INFINITY, primaryKeyId: '' }
  }
  let soonest = Number.POSITIVE_INFINITY
  let soonestKey = keys[0]!.keyId
  const readyKeys: string[] = []
  let stickyReady = false
  for (const key of keys) {
    const rem = cooldowns.cooldownRemainingMs(provider.id, key.keyId, now)
    if (rem === 0) {
      readyKeys.push(key.keyId)
      if (stickyKeyId && key.keyId === stickyKeyId) {
        stickyReady = true
      }
    } else if (rem < soonest) {
      soonest = rem
      soonestKey = key.keyId
    }
  }
  if (readyKeys.length === 0) {
    return { ready: false, soonestCooldownMs: soonest, primaryKeyId: soonestKey }
  }
  if (stickyReady && stickyKeyId) {
    const stickySnap = health.snapshot(provider.id, stickyKeyId)?.rateLimit ?? null
    const stickyAllowed =
      strategy === 'pace'
        ? canPaceCandidate(stickySnap, approxInputTokens, now)
        : strategy === 'smart'
          ? utilizationOf(stickySnap, now) < 0.95
          : true
    if (stickyAllowed) {
      return { ready: true, soonestCooldownMs: 0, primaryKeyId: stickyKeyId }
    }
  }
  let bestKey = readyKeys[0]!
  if (readyKeys.length > 1 && strategy === 'smart') {
    let bestScore = health.smartScore(provider.id, bestKey, now)
    for (let i = 1; i < readyKeys.length; i += 1) {
      const score = health.smartScore(provider.id, readyKeys[i]!, now)
      if (score < bestScore) {
        bestScore = score
        bestKey = readyKeys[i]!
      }
    }
  } else if (readyKeys.length > 1 && strategy === 'pace') {
    const comparePaceKey = (a: string, b: string): number => {
      const sa = health.snapshot(provider.id, a)
      const sb = health.snapshot(provider.id, b)
      const rla = sa?.rateLimit ?? null
      const rlb = sb?.rateLimit ?? null
      const pa = canPaceCandidate(rla, approxInputTokens, now) ? 0 : 1
      const pb = canPaceCandidate(rlb, approxInputTokens, now) ? 0 : 1
      if (pa !== pb) {
        return pa - pb
      }
      if (pa === 1) {
        const da = blockingResetDelayMs(rla, approxInputTokens, now) ?? Number.POSITIVE_INFINITY
        const db = blockingResetDelayMs(rlb, approxInputTokens, now) ?? Number.POSITIVE_INFINITY
        if (da !== db) {
          return da - db
        }
      }
      const ud = utilizationOf(rla, now) - utilizationOf(rlb, now)
      return ud !== 0 ? ud : (sa?.inflight ?? 0) - (sb?.inflight ?? 0)
    }
    for (let i = 1; i < readyKeys.length; i += 1) {
      if (comparePaceKey(readyKeys[i]!, bestKey) < 0) {
        bestKey = readyKeys[i]!
      }
    }
  }
  return { ready: true, soonestCooldownMs: 0, primaryKeyId: bestKey }
}

/** Orders enabled, key-available targets of a Route Group with warm cache affinity & `Cheapest`. */
export function selectRouteGroupCandidates(params: {
  group: ModelFabricRouteGroup
  resolvedProviders: readonly {
    provider: ModelFabricProvider
    modelId: string
    keys: readonly ActiveKeySecret[]
  }[]
  sticky: CacheAffinityEntry | null
  cooldowns: KeyCooldownTracker
  health: KeyHealthTracker
  approxInputTokens?: number
  now?: number
  overrides?: readonly PelagoModelClassificationOverride[]
  agent?: BotAgent
}): { ordered: ResolvedRouteGroupTarget[]; paceWaitMs: number } {
  const { group, resolvedProviders, sticky, cooldowns, health } = params
  const now = params.now ?? Date.now()
  const ready: ResolvedRouteGroupTarget[] = []
  const cooled: ResolvedRouteGroupTarget[] = []

  for (const item of resolvedProviders) {
    if (!item.provider.enabled) {
      continue
    }
    if (item.provider.authHeaderMode !== 'none' && item.keys.length === 0) {
      continue
    }
    const isStickyTarget =
      sticky !== null &&
      sticky.providerId === item.provider.id &&
      sticky.modelId.toLowerCase() === item.modelId.toLowerCase()
    const status = summarizeReadiness(
      item.provider,
      item.keys,
      cooldowns,
      health,
      group.strategy,
      isStickyTarget ? sticky.keyId : null,
      params.approxInputTokens ?? 0,
      now
    )
    const entry: ResolvedRouteGroupTarget = {
      provider: item.provider,
      modelId: item.modelId,
      keys: item.keys,
      primaryKeyId: status.primaryKeyId,
      ready: status.ready,
      soonestCooldownMs: status.soonestCooldownMs
    }
    if (entry.ready) {
      ready.push(entry)
    } else {
      cooled.push(entry)
    }
  }

  cooled.sort((a, b) => a.soonestCooldownMs - b.soonestCooldownMs)
  if (ready.length === 0) {
    return { ordered: cooled, paceWaitMs: 0 }
  }

  const stickyIndex = sticky
    ? ready.findIndex(
        (t) =>
          t.provider.id === sticky.providerId &&
          t.modelId.toLowerCase() === sticky.modelId.toLowerCase()
      )
    : -1

  if (group.strategy === 'cheapest') {
    const scored = ready.map((target, idx) => ({
      target,
      idx,
      cost: estimateTargetEffectiveCostPer1M(
        target.provider,
        target.modelId,
        idx === stickyIndex,
        params.overrides,
        params.agent
      )
    }))
    scored.sort((a, b) => {
      if (a.cost !== b.cost) {
        return a.cost - b.cost
      }
      if (a.idx === stickyIndex) {
        return -1
      }
      if (b.idx === stickyIndex) {
        return 1
      }
      return a.idx - b.idx
    })
    return { ordered: [...scored.map((s) => s.target), ...cooled], paceWaitMs: 0 }
  }

  const permuted = health.orderCandidates({
    scopeId: `group:${group.id}`,
    strategy: group.strategy,
    items: ready,
    idOf: (t) => ({ providerId: t.provider.id, keyId: t.primaryKeyId }),
    stickyIndex,
    approxInputTokens: params.approxInputTokens,
    now
  })
  return { ordered: [...permuted.ordered, ...cooled], paceWaitMs: permuted.paceWaitMs }
}

/** Projects Route Group key selection & strategy override into per-provider failover options without re-pinning bypassed sticky keys. */
export function resolveTargetKeyDispatchOptions(params: {
  isGroup: boolean
  groupStrategy?: ModelFabricRouteGroup['strategy']
  providerId: string
  modelId: string
  primaryKeyId?: string | null
  sticky: { providerId: string; modelId: string; keyId: string } | null
}): {
  stickyKeyId: string | null
  preferredKeyId: string | null
  strategyOverride?: Exclude<ModelFabricRouteGroup['strategy'], 'cheapest'>
} {
  const { isGroup, groupStrategy, providerId, modelId, primaryKeyId, sticky } = params
  const rawSticky =
    sticky &&
    sticky.providerId === providerId &&
    sticky.modelId.toLowerCase() === modelId.toLowerCase()
      ? sticky.keyId
      : null
  const preferredKeyId = isGroup ? (primaryKeyId ?? null) : null
  const stickyKeyId = isGroup && preferredKeyId && preferredKeyId !== rawSticky ? null : rawSticky
  const strategyOverride =
    isGroup && groupStrategy && groupStrategy !== 'cheapest' ? groupStrategy : undefined
  return { stickyKeyId, preferredKeyId, ...(strategyOverride ? { strategyOverride } : {}) }
}
