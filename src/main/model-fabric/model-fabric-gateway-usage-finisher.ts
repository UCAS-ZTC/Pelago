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
  tokensEstimated?: boolean
  tokenSource?: 'gateway' | 'char_estimate'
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
  let streamedBytes = 0

  const emitOnce = (
    usage: ModelFabricIrUsage | null,
    recordAffinity: boolean,
    tokensEstimated = false
  ): void => {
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
      ...(cacheSignal ? { cacheSignal } : {}),
      ...(tokensEstimated ? { tokensEstimated: true, tokenSource: 'char_estimate' as const } : {})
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
    onStreamBytes: (byteLen: number) => {
      if (Number.isFinite(byteLen) && byteLen > 0) {
        streamedBytes += byteLen
      }
    },
    finishSuccess: (usage: ModelFabricIrUsage | null) => {
      if (!input.signal.aborted) {
        emitOnce(usage, true, false)
      } else if (usage && hasAnyIrUsage(usage)) {
        emitOnce(usage, false, false)
      }
    },
    flushPartialUsage: () => {
      if (usageReported) {
        return
      }
      // Estimate ~1 token per 8 raw SSE bytes (accounting for JSON framing + bilingual text).
      const estOut = streamedBytes > 64 ? Math.max(1, Math.round(streamedBytes / 8)) : 0
      if (partialStreamUsage && hasAnyIrUsage(partialStreamUsage)) {
        if (partialStreamUsage.outputTokens > 0 || estOut === 0) {
          emitOnce(partialStreamUsage, false, false)
        } else {
          emitOnce({ ...partialStreamUsage, outputTokens: estOut }, false, true)
        }
        return
      }
      const safeInput =
        Number.isFinite(input.approxInputTokens) && input.approxInputTokens > 0
          ? Math.round(input.approxInputTokens)
          : 0
      if (estOut > 0 && safeInput >= 0) {
        emitOnce(
          {
            inputTokens: safeInput,
            outputTokens: estOut,
            cacheReadTokens: 0,
            cacheCreationTokens: 0
          },
          false,
          true
        )
      }
    }
  }
}
