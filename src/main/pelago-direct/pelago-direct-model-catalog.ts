// In-memory Model Fabric catalog probe, readiness check & selection resolver for Pelago Direct.
import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  isSafeModelFabricModelId,
  isSafeModelFabricProviderId,
  type ModelFabricSelectionRef
} from '../../shared/model-fabric/model-fabric-identifiers'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { collectAllImBridgeVaultSecrets } from '../im-bridge/im-bridge-vault'
import { collectAllPelagoA2aVaultSecrets } from '../pelago-a2a/pelago-a2a-vault'
import type { AgentModelCatalogProbe } from '../native-chat/agent-model-catalog/agent-model-catalog-discovery'

function isModelExplicitlyDisabled(provider: ModelFabricProvider, modelId: string): boolean {
  const lower = modelId.trim().toLowerCase()
  const entry = provider.models.find((m) => m.id.trim().toLowerCase() === lower)
  return Boolean(entry && entry.enabled === false)
}

function isProviderReady(provider: ModelFabricProvider): boolean {
  if (!provider.enabled) {
    return false
  }
  const hasEnabledModel = provider.models.some((m) => m.id.trim().length > 0 && m.enabled !== false)
  if (!hasEnabledModel) {
    return false
  }
  return provider.authHeaderMode === 'none' || provider.keys.some((k) => k.enabled)
}

function isRouteGroupReady(
  group: ModelFabricRouteGroup,
  providerById: ReadonlyMap<string, ModelFabricProvider>
): boolean {
  if (!group.enabled) {
    return false
  }
  return group.targets.some((t) => {
    if (t.enabled === false) {
      return false
    }
    const provider = providerById.get(t.providerId)
    return Boolean(
      provider && isProviderReady(provider) && !isModelExplicitlyDisabled(provider, t.modelId)
    )
  })
}

function isSelectionReady(
  sel: ModelFabricSelectionRef,
  providers: readonly ModelFabricProvider[],
  routeGroups: readonly ModelFabricRouteGroup[]
): boolean {
  const byId = new Map(providers.map((p) => [p.id, p]))
  if (sel.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    const group = routeGroups.find((g) => g.id === sel.modelId)
    return Boolean(group && isRouteGroupReady(group, byId))
  }
  const provider = byId.get(sel.providerId)
  return Boolean(
    provider && isProviderReady(provider) && !isModelExplicitlyDisabled(provider, sel.modelId)
  )
}

export function formatPelagoDirectModelOptionId(providerId: string, modelId: string): string {
  return `${providerId}/${modelId}`
}

/** Splits on the FIRST slash so nested model IDs (e.g. `openrouter/anthropic/claude-sonnet-4`) stay intact. */
export function parsePelagoDirectModelOptionId(
  raw: string | undefined
): ModelFabricSelectionRef | null {
  const trimmed = raw?.trim() ?? ''
  if (!trimmed) {
    return null
  }
  const slash = trimmed.indexOf('/')
  if (slash <= 0 || slash >= trimmed.length - 1) {
    return null
  }
  const providerId = trimmed.slice(0, slash).trim()
  const modelId = trimmed.slice(slash + 1).trim()
  const validProvider =
    providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID || isSafeModelFabricProviderId(providerId)
  if (!validProvider || !isSafeModelFabricModelId(modelId)) {
    return null
  }
  return { providerId, modelId }
}

/** True when at least one enabled Model Fabric provider (or Route Group) is ready for in-process calls. */
export async function isPelagoDirectReady(): Promise<boolean> {
  try {
    const snapshot = await getHostModelFabricProviderStore().listProviders()
    if (snapshot.providers.some(isProviderReady)) {
      return true
    }
    const byId = new Map(snapshot.providers.map((p) => [p.id, p]))
    return snapshot.routeGroups.some((g) => isRouteGroupReady(g, byId))
  } catch {
    return false
  }
}

/** Builds structured chat model picker entries purely from the in-memory Model Fabric store. */
export async function listPelagoDirectModelOptions(): Promise<{
  models: AgentSessionModelOption[]
  defaultModelId: string | null
  defaultSelection: ModelFabricSelectionRef | null
}> {
  const snapshot = await getHostModelFabricProviderStore()
    .listProviders()
    .catch(() => ({ providers: [], routeGroups: [] }))
  const models: AgentSessionModelOption[] = []
  const byId = new Map<string, ModelFabricProvider>()
  let defaultSelection: ModelFabricSelectionRef | null = null

  for (const provider of snapshot.providers) {
    byId.set(provider.id, provider)
    if (!isProviderReady(provider)) {
      continue
    }
    const providerLabel = provider.label.trim() || provider.id
    for (const entry of provider.models) {
      const modelId = entry.id.trim()
      if (!modelId || entry.enabled === false) {
        continue
      }
      const isDefault = models.length === 0
      if (isDefault) {
        defaultSelection = { providerId: provider.id, modelId }
      }
      models.push({
        id: formatPelagoDirectModelOptionId(provider.id, modelId),
        label: entry.displayName?.trim() || modelId,
        description: providerLabel,
        isDefault,
        efforts: []
      })
    }
  }

  for (const group of snapshot.routeGroups) {
    if (!isRouteGroupReady(group, byId)) {
      continue
    }
    const isDefault = models.length === 0
    if (isDefault) {
      defaultSelection = { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: group.id }
    }
    models.push({
      id: formatPelagoDirectModelOptionId(PELAGO_ROUTE_GROUP_PROVIDER_ID, group.id),
      label: group.label.trim() || group.id,
      description: `Route Group · ${group.strategy}`,
      isDefault,
      efforts: []
    })
  }

  return { models, defaultModelId: models[0]?.id ?? null, defaultSelection }
}

/** Zero-spawn in-process `AgentModelCatalogProbe` for Pelago Direct. */
export function createPelagoDirectModelCatalogProbe(): AgentModelCatalogProbe {
  const probe: AgentModelCatalogProbe = async () => {
    const { models, defaultModelId } = await listPelagoDirectModelOptions()
    return {
      models,
      origin: 'probe',
      complete: true,
      ...(defaultModelId ? { configured: { model: defaultModelId } } : {})
    }
  }
  return probe
}

/** Resolves the active Model Fabric selection with deterministic precedence, skipping disabled stale refs. */
export async function resolvePelagoDirectSelection(input: {
  turnModelOption?: string
  explicitUserModelOption?: string
  recordModelFabric?: ModelFabricSelectionRef | null
  botModelFabric?: ModelFabricSelectionRef | null
  savedModelOption?: string
}): Promise<{ selection: ModelFabricSelectionRef; explicit: boolean } | null> {
  const snapshot = await getHostModelFabricProviderStore()
    .listProviders()
    .catch(() => ({ providers: [], routeGroups: [] }))
  const ready = (sel: ModelFabricSelectionRef): boolean =>
    isSelectionReady(sel, snapshot.providers, snapshot.routeGroups)

  const turnParsed = parsePelagoDirectModelOptionId(input.turnModelOption)
  if (turnParsed) {
    return ready(turnParsed) ? { selection: turnParsed, explicit: true } : null
  }
  const candidates: { sel: ModelFabricSelectionRef | null | undefined; explicit: boolean }[] = [
    { sel: parsePelagoDirectModelOptionId(input.explicitUserModelOption), explicit: true },
    { sel: input.recordModelFabric, explicit: true },
    { sel: input.botModelFabric, explicit: false },
    { sel: parsePelagoDirectModelOptionId(input.savedModelOption), explicit: true }
  ]
  for (const c of candidates) {
    if (c.sel && ready(c.sel)) {
      return { selection: c.sel, explicit: c.explicit }
    }
  }
  const { defaultSelection } = await listPelagoDirectModelOptions()
  return defaultSelection ? { selection: defaultSelection, explicit: false } : null
}

/** Single-pass read of ALL stored Model Fabric & IM Bridge secrets for shell sealing & scrubbing. */
export async function collectActiveModelFabricVaultSecrets(): Promise<string[]> {
  const combined = new Set<string>()
  for (const secret of await collectAllImBridgeVaultSecrets()) {
    const trimmed = secret.trim()
    if (trimmed.length >= 3) {
      combined.add(trimmed)
    }
  }
  for (const secret of await collectAllPelagoA2aVaultSecrets()) {
    const trimmed = secret.trim()
    if (trimmed.length >= 3) {
      combined.add(trimmed)
    }
  }
  try {
    const store = getHostModelFabricProviderStore()
    if (store.listAllVaultSecrets) {
      for (const secret of await store.listAllVaultSecrets()) {
        const trimmed = secret.trim()
        if (trimmed.length >= 3) {
          combined.add(trimmed)
        }
      }
      return [...combined]
    }
    const snapshot = await store.listProviders()
    const activeProviders = snapshot.providers.filter(
      (provider) => provider.authHeaderMode !== 'none' && provider.keys.length > 0
    )
    const allKeyGroups = await Promise.all(
      activeProviders.map((provider) => store.resolveActiveKeySecrets(provider.id).catch(() => []))
    )
    for (const keys of allKeyGroups) {
      for (const k of keys) {
        const trimmed = k.secret.trim()
        if (trimmed.length >= 3) {
          combined.add(trimmed)
        }
      }
    }
  } catch {
    // Return any already-collected secrets on partial failure.
  }
  return [...combined]
}
