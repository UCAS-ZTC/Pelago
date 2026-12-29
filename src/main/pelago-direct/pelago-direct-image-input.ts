// Tri-state image input capability resolution (`supported` / `unsupported` / `unknown`) for Pelago Direct UI warnings.
import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'
import type { AgentSessionImageInputSupport } from '../../shared/agent-session/options/protocol/agent-session-options-result'
import type { ModelFabricSelectionRef } from '../../shared/model-fabric/model-fabric-identifiers'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricModelEntry,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import { classifyModelBuiltin } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { EXPLICIT_VL_NAME_RE, KNOWN_TEXT_ONLY_MODEL_RE } from './pelago-direct-vision-gate'
import { getCachedProbedModelVision } from './pelago-direct-vision-probe-cache'

export type DirectModelImageInputSnapshot = {
  providers: readonly ModelFabricProvider[]
  routeGroups?: readonly ModelFabricRouteGroup[]
}

/**
 * Tri-state image input capability for one Model Routing Center model entry.
 * Unlike the fail-closed runtime gate, unknown models return `'unknown'` so the composer never guesses.
 */
export function classifyModelEntryImageInput(
  modelId: string,
  entry?: Pick<ModelFabricModelEntry, 'supportsVision' | 'specialties' | 'isRouteGroup'> | null
): AgentSessionImageInputSupport {
  if (entry?.supportsVision === true) {
    return 'supported'
  }
  if (entry?.supportsVision === false) {
    return 'unsupported'
  }
  if (entry?.specialties?.includes('vision')) {
    return 'supported'
  }
  const trimmed = modelId.trim()
  if (!trimmed || entry?.isRouteGroup || trimmed.toLowerCase().startsWith('group/')) {
    return 'unknown'
  }
  if (KNOWN_TEXT_ONLY_MODEL_RE.test(trimmed)) {
    return 'unsupported'
  }
  const builtin = classifyModelBuiltin('pelago-direct', trimmed)
  if (builtin.matchedBuiltin && builtin.specialties.includes('vision')) {
    return 'supported'
  }
  if (EXPLICIT_VL_NAME_RE.test(trimmed)) {
    return 'supported'
  }
  return 'unknown'
}

/** Resolves tri-state image input capability for a direct provider model or route group from a loaded snapshot. */
export function resolveDirectModelImageInputFromSnapshot(
  selection: ModelFabricSelectionRef | null | undefined,
  snapshot: DirectModelImageInputSnapshot
): AgentSessionImageInputSupport {
  if (!selection?.modelId?.trim()) {
    return 'unknown'
  }
  if (selection.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    const group = snapshot.routeGroups?.find((g) => g.id === selection.modelId && g.enabled)
    if (!group || group.targets.length === 0) {
      return 'unknown'
    }
    let supportedCount = 0
    let unsupportedCount = 0
    let total = 0
    for (const target of group.targets) {
      if (target.enabled === false) {
        continue
      }
      const provider = snapshot.providers.find((p) => p.id === target.providerId && p.enabled)
      if (!provider) {
        continue
      }
      const lower = target.modelId.trim().toLowerCase()
      const entry = provider.models.find((m) => m.id.trim().toLowerCase() === lower)
      if (entry?.enabled === false) {
        continue
      }
      total += 1
      let verdict = classifyModelEntryImageInput(target.modelId, entry)
      if (verdict === 'unknown') {
        const cached = getCachedProbedModelVision(provider.id, target.modelId, provider.updatedAt)
        if (cached !== undefined) {
          verdict = cached ? 'supported' : 'unsupported'
        }
      }
      if (verdict === 'supported') {
        supportedCount += 1
      } else if (verdict === 'unsupported') {
        unsupportedCount += 1
      } else {
        return 'unknown'
      }
    }
    if (total === 0) {
      return 'unknown'
    }
    if (supportedCount === total) {
      return 'supported'
    }
    if (unsupportedCount === total) {
      return 'unsupported'
    }
    return 'unknown'
  }
  const provider = snapshot.providers.find((p) => p.id === selection.providerId)
  if (provider) {
    const lower = selection.modelId.trim().toLowerCase()
    const entry = provider.models.find((m) => m.id.trim().toLowerCase() === lower)
    const verdict = classifyModelEntryImageInput(selection.modelId, entry)
    if (verdict === 'unknown') {
      const cached = getCachedProbedModelVision(provider.id, selection.modelId, provider.updatedAt)
      if (cached !== undefined) {
        return cached ? 'supported' : 'unsupported'
      }
    }
    return verdict
  }
  return classifyModelEntryImageInput(selection.modelId)
}

/** Async tri-state image input lookup against the Model Routing Center provider store. */
export async function resolveDirectModelImageInput(
  selection: ModelFabricSelectionRef | null | undefined,
  store?: Pick<ModelFabricRuntimeService['store'], 'listProviders'>
): Promise<AgentSessionImageInputSupport> {
  if (!selection?.modelId?.trim()) {
    return 'unknown'
  }
  if (!store) {
    return classifyModelEntryImageInput(selection.modelId)
  }
  try {
    const snapshot = await store.listProviders()
    return resolveDirectModelImageInputFromSnapshot(selection, snapshot)
  } catch {
    return 'unknown'
  }
}

/** Annotates Pelago Direct model picker options with known `supportsVision` booleans (`undefined` = unknown). */
export function applyPelagoDirectModelVisionFlags(
  models: AgentSessionModelOption[],
  snapshot: DirectModelImageInputSnapshot
): void {
  for (const option of models) {
    const slash = option.id.indexOf('/')
    if (slash <= 0 || slash >= option.id.length - 1) {
      continue
    }
    const verdict = resolveDirectModelImageInputFromSnapshot(
      { providerId: option.id.slice(0, slash), modelId: option.id.slice(slash + 1) },
      snapshot
    )
    if (verdict !== 'unknown') {
      option.supportsVision = verdict === 'supported'
    }
  }
}
