// Bounded in-memory cache and serialized store persistence for vision-probe verdicts.
import { BoundedMap } from '../../shared/collections/bounded-map'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { notifyModelFabricProvidersChanged } from '../model-fabric/model-fabric-change-events'
import type { ModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'

const MAX_CACHED_VISION_RESULTS = 512

const probedVisionCache = new BoundedMap<string, boolean>({
  maxEntries: MAX_CACHED_VISION_RESULTS
})
const providerPersistQueues = new Map<string, Promise<void>>()

export type VisionProbeStore = Pick<ModelFabricProviderStore, 'listProviders'> &
  Partial<Pick<ModelFabricProviderStore, 'recordProbedModelVision' | 'replaceProviderModels'>>

function buildVisionCacheKey(
  providerId: string,
  modelId: string,
  providerUpdatedAt: number
): string {
  return `${providerId}\0${modelId.trim().toLowerCase()}\0${providerUpdatedAt}`
}

/** Reads a cached vision-probe verdict bound to `(providerId, modelId, provider.updatedAt)`. */
export function getCachedProbedModelVision(
  providerId: string,
  modelId: string,
  providerUpdatedAt: number
): boolean | undefined {
  if (!providerId || !modelId.trim() || !Number.isFinite(providerUpdatedAt)) {
    return undefined
  }
  return probedVisionCache.get(buildVisionCacheKey(providerId, modelId, providerUpdatedAt))
}

/** Caches a vision-probe verdict for an unlisted model and invalidates Pelago Direct model catalogs. */
export function setCachedProbedModelVision(
  providerId: string,
  modelId: string,
  providerUpdatedAt: number,
  supportsVision: boolean
): void {
  if (!providerId || !modelId.trim() || !Number.isFinite(providerUpdatedAt)) {
    return
  }
  const key = buildVisionCacheKey(providerId, modelId, providerUpdatedAt)
  const prev = probedVisionCache.get(key)
  probedVisionCache.set(key, supportsVision)
  if (prev !== supportsVision) {
    notifyModelFabricProvidersChanged()
  }
}

/** Persists a conclusive vision-probe verdict safely, serializing fallback writes per provider. */
export async function persistProbedModelVision(
  store: VisionProbeStore | undefined,
  providerId: string,
  modelId: string,
  supportsVision: boolean
): Promise<void> {
  if (!store) {
    return
  }
  await runKeyedSerializedOperation(providerPersistQueues, providerId, async () => {
    let fallbackUpdatedAt: number | undefined
    try {
      if (store.recordProbedModelVision) {
        const outcome = await store.recordProbedModelVision(providerId, modelId, supportsVision)
        if (outcome.reason === 'model_not_listed' && outcome.providerUpdatedAt !== undefined) {
          setCachedProbedModelVision(providerId, modelId, outcome.providerUpdatedAt, supportsVision)
        }
        return
      }
      const snapshot = await store.listProviders()
      const provider = snapshot.providers.find((p) => p.id === providerId)
      if (!provider) {
        return
      }
      fallbackUpdatedAt = provider.updatedAt
      const folded = modelId.trim().toLowerCase()
      const modelIdx = provider.models.findIndex((m) => m.id.trim().toLowerCase() === folded)
      if (modelIdx === -1) {
        setCachedProbedModelVision(providerId, modelId, provider.updatedAt, supportsVision)
        return
      }
      const entry = provider.models[modelIdx]!
      if (entry.supportsVision !== undefined && entry.supportsVisionSource !== 'probe') {
        return
      }
      if (!store.replaceProviderModels) {
        setCachedProbedModelVision(providerId, modelId, provider.updatedAt, supportsVision)
        return
      }
      const nextModels = [...provider.models]
      nextModels[modelIdx] = { ...entry, supportsVision, supportsVisionSource: 'probe' }
      await store.replaceProviderModels(providerId, nextModels)
    } catch {
      if (fallbackUpdatedAt !== undefined) {
        setCachedProbedModelVision(providerId, modelId, fallbackUpdatedAt, supportsVision)
      }
    }
  })
}

export function clearProbedModelVisionCacheForTests(): void {
  probedVisionCache.clear()
}
