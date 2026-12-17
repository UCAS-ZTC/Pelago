// Idempotent once-only FinOps usage & cache-affinity settlement for Model Fabric proxy requests.
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type { CacheAffinityCoordinator } from './model-fabric-cache-affinity'
import {
  emptyCacheSignal,
  mergeCacheSignalMax,
  resolveMeasuredCacheTtlMs,
  type ModelFabricCacheSignal
} from './model-fabric-cache-signal'
import { hasAnyIrUsage, type ModelFabricIrUsage } from './model-fabric-ir-types'

export type ProxyUsageReport = {
  providerId: string
  modelId: string
  protocol: ModelFabricProtocol
  usage: ModelFabricIrUsage | null
  cacheSignal?: ModelFabricCacheSignal
}

/** Tracks cache signals and guarantees at-most-once FinOps usage reporting across clean finishes and stream aborts. */
export function createGatewayUsageFinisher(input: {
  routeKind: string
  providerId: string
  providerBaseUrl: string
  protocol: ModelFabricProtocol
  modelId: string
  usedKeyId: string | null
  scopeKey: string | null
  approxInputTokens: number
  signal: AbortSignal
  affinity: CacheAffinityCoordinator
  onUsage: (report: ProxyUsageReport) => void
}) {
  const cacheAcc = emptyCacheSignal()
  let usageReported = false
  let partialStreamUsage: ModelFabricIrUsage | null = null

  const emitOnce = (usage: ModelFabricIrUsage | null, recordAffinity: boolean): void => {
    if (usageReported || input.routeKind !== 'infer') {
      return
    }
    const hasCacheSig = cacheAcc.ephemeral5mTokens > 0 || cacheAcc.ephemeral1hTokens > 0
    const cacheSignal = hasCacheSig ? { ...cacheAcc } : undefined
    if (recordAffinity) {
      const ttlMs = resolveMeasuredCacheTtlMs({
        protocol: input.protocol,
        baseUrl: input.providerBaseUrl,
        usage,
        cacheSignal,
        approxInputTokens: input.approxInputTokens
      })
      if (ttlMs !== null && input.scopeKey) {
        input.affinity.record({
          scopeKey: input.scopeKey,
          providerId: input.providerId,
          modelId: input.modelId,
          keyId: input.usedKeyId ?? '__keyless__',
          ttlMs
        })
      }
    }
    usageReported = true
    input.onUsage({
      providerId: input.providerId,
      modelId: input.modelId,
      protocol: input.protocol,
      usage,
      ...(cacheSignal ? { cacheSignal } : {})
    })
  }

  return {
    onCacheSignal: (sig: ModelFabricCacheSignal | null) => {
      if (sig) {
        mergeCacheSignalMax(cacheAcc, sig)
      }
    },
    onUsageSnapshot: (snap: ModelFabricIrUsage) => {
      partialStreamUsage = snap
    },
    finishSuccess: (usage: ModelFabricIrUsage | null) => {
      if (!input.signal.aborted) {
        emitOnce(usage, true)
      } else if (usage && hasAnyIrUsage(usage)) {
        emitOnce(usage, false)
      }
    },
    flushPartialUsage: () => {
      if (partialStreamUsage && hasAnyIrUsage(partialStreamUsage)) {
        emitOnce(partialStreamUsage, false)
      }
    }
  }
}
