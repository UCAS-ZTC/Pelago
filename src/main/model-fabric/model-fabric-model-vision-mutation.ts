// Pure helpers for probe-safe `supportsVision` updates without triggering cross-origin key rules.
import type {
  ModelFabricModelEntry,
  ModelFabricProvider
} from '../../shared/model-fabric/model-fabric-schemas'

export type RecordProbedModelVisionResult = {
  persisted: boolean
  reason: 'saved' | 'preserved_user' | 'model_not_listed' | 'provider_not_found'
  providerUpdatedAt?: number
}

/**
 * Normalizes `supportsVisionSource` across user/config model list writes:
 * - Clears orphan `supportsVisionSource` when `supportsVision` is removed.
 * - Promotes `supportsVisionSource` to `'user'` if a write changed `supportsVision` while carrying a stale `'probe'` tag.
 */
export function normalizeModelVisionSources(
  nextModels: readonly ModelFabricModelEntry[],
  previousModels: readonly ModelFabricModelEntry[] = []
): ModelFabricModelEntry[] {
  const prevByFolded = new Map<string, ModelFabricModelEntry>()
  for (const prev of previousModels) {
    prevByFolded.set(prev.id.trim().toLowerCase(), prev)
  }
  return nextModels.map((entry) => {
    if (entry.supportsVision === undefined) {
      if (entry.supportsVisionSource === undefined) {
        return entry
      }
      const { supportsVisionSource: _dropped, ...rest } = entry
      return rest
    }
    if (entry.supportsVisionSource === 'probe') {
      const prev = prevByFolded.get(entry.id.trim().toLowerCase())
      if (prev?.supportsVision === entry.supportsVision && prev.supportsVisionSource === 'probe') {
        return entry
      }
      return { ...entry, supportsVisionSource: 'user' as const }
    }
    return entry
  })
}

/**
 * Applies a probed `supportsVision` verdict to one listed model entry without modifying any other
 * provider or model field. Never overwrites a user-owned `supportsVision` value.
 */
export function buildProbedVisionProviderUpdate(
  providers: readonly ModelFabricProvider[],
  providerId: string,
  modelId: string,
  supportsVision: boolean
): { next: ModelFabricProvider[] | null; result: RecordProbedModelVisionResult } {
  const providerIdx = providers.findIndex((p) => p.id === providerId)
  if (providerIdx === -1) {
    return { next: null, result: { persisted: false, reason: 'provider_not_found' } }
  }
  const current = providers[providerIdx]!
  const folded = modelId.trim().toLowerCase()
  const modelIdx = current.models.findIndex((m) => m.id.trim().toLowerCase() === folded)
  if (modelIdx === -1) {
    return {
      next: null,
      result: {
        persisted: false,
        reason: 'model_not_listed',
        providerUpdatedAt: current.updatedAt
      }
    }
  }
  const entry = current.models[modelIdx]!
  // Pre-existing explicit `supportsVision` without a `'probe'` source is treated as user-owned.
  if (entry.supportsVision !== undefined && entry.supportsVisionSource !== 'probe') {
    return {
      next: null,
      result: {
        persisted: false,
        reason: 'preserved_user',
        providerUpdatedAt: current.updatedAt
      }
    }
  }
  if (entry.supportsVision === supportsVision && entry.supportsVisionSource === 'probe') {
    return {
      next: null,
      result: {
        persisted: true,
        reason: 'saved',
        providerUpdatedAt: current.updatedAt
      }
    }
  }
  const nextModels = [...current.models]
  nextModels[modelIdx] = {
    ...entry,
    supportsVision,
    supportsVisionSource: 'probe'
  }
  const nextProviders = [...providers]
  nextProviders[providerIdx] = { ...current, models: nextModels }
  return {
    next: nextProviders,
    result: {
      persisted: true,
      reason: 'saved',
      providerUpdatedAt: current.updatedAt
    }
  }
}
