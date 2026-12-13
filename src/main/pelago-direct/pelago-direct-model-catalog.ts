// In-memory Model Fabric catalog probe, readiness check & selection resolver for Pelago Direct.
import type { AgentSessionModelOption } from '../../shared/agent-session/options/model-catalog/agent-session-model-option'
import {
  isSafeModelFabricModelId,
  isSafeModelFabricProviderId,
  type ModelFabricSelectionRef
} from '../../shared/model-fabric/model-fabric-identifiers'
import { normalizePelagoDefaultModelFabric } from '../../shared/agent-launch/catalog/pelago-external-agent-policy'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  isReservedRouteGroupProviderId,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../shared/model-fabric/model-fabric-schemas'
import {
  isModelExplicitlyDisabledOnProvider,
  isModelFabricProviderRunnable,
  isModelFabricRouteGroupRunnable
} from '../../shared/model-fabric/model-fabric-readiness'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { collectAllImBridgeVaultSecrets } from '../im-bridge/im-bridge-vault'
import { collectAllPelagoA2aVaultSecrets } from '../pelago-a2a/pelago-a2a-vault'
import { collectAllPelagoCredentialVaultSecrets } from '../bots/pelago-vault/pelago-credential-vault-store'
import type { AgentModelCatalogProbe } from '../native-chat/agent-model-catalog/agent-model-catalog-discovery'

let hostGlobalDefaultModelFabricReader: (() => ModelFabricSelectionRef | null) | null = null

export function setHostGlobalDefaultModelFabricReader(
  reader: (() => ModelFabricSelectionRef | null) | null
): void {
  hostGlobalDefaultModelFabricReader = reader
}

export function readHostGlobalDefaultModelFabric(): ModelFabricSelectionRef | null {
  return normalizePelagoDefaultModelFabric(hostGlobalDefaultModelFabricReader?.() ?? null)
}

function isSelectionReady(
  sel: ModelFabricSelectionRef,
  providers: readonly ModelFabricProvider[],
  routeGroups: readonly ModelFabricRouteGroup[],
  options?: { requireListedModel?: boolean }
): boolean {
  const normalized = normalizePelagoDefaultModelFabric(sel)
  if (!normalized) {
    return false
  }
  const byId = new Map(providers.map((p) => [p.id, p]))
  if (normalized.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    const group = routeGroups.find((g) => g.id === normalized.modelId)
    return Boolean(group && isModelFabricRouteGroupRunnable(group, byId))
  }
  const provider = byId.get(normalized.providerId)
  if (
    !provider ||
    !isModelFabricProviderRunnable(provider) ||
    isModelExplicitlyDisabledOnProvider(provider, normalized.modelId)
  ) {
    return false
  }
  if (options?.requireListedModel) {
    const lower = normalized.modelId.toLowerCase()
    return provider.models.some((m) => m.id.trim().toLowerCase() === lower && m.enabled !== false)
  }
  return true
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
    providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID
      ? isSafeModelFabricProviderId(modelId) && !isReservedRouteGroupProviderId(modelId)
      : isSafeModelFabricProviderId(providerId) && isSafeModelFabricModelId(modelId)
  if (!validProvider) {
    return null
  }
  return { providerId, modelId }
}

/** True when at least one enabled Model Fabric provider (or Route Group) is ready for in-process calls. */
export async function isPelagoDirectReady(): Promise<boolean> {
  try {
    const snapshot = await getHostModelFabricProviderStore().listProviders()
    if (snapshot.providers.some(isModelFabricProviderRunnable)) {
      return true
    }
    const byId = new Map(snapshot.providers.map((p) => [p.id, p]))
    return snapshot.routeGroups.some((g) => isModelFabricRouteGroupRunnable(g, byId))
  } catch {
    return false
  }
}

/** Builds structured chat model picker entries purely from the in-memory Model Fabric store. */
export async function listPelagoDirectModelOptions(
  preferredDefault?: ModelFabricSelectionRef | null
): Promise<{
  models: AgentSessionModelOption[]
  defaultModelId: string | null
  defaultSelection: ModelFabricSelectionRef | null
}> {
  const snapshot = await getHostModelFabricProviderStore()
    .listProviders()
    .catch(() => ({ providers: [], routeGroups: [] }))
  const models: AgentSessionModelOption[] = []
  const byId = new Map<string, ModelFabricProvider>()
  const normalizedPreferred = normalizePelagoDefaultModelFabric(
    preferredDefault !== undefined ? preferredDefault : readHostGlobalDefaultModelFabric()
  )
  const preferredReady =
    normalizedPreferred &&
    isSelectionReady(normalizedPreferred, snapshot.providers, snapshot.routeGroups, {
      requireListedModel: true
    })
      ? normalizedPreferred
      : null
  const preferredOptionId = preferredReady
    ? formatPelagoDirectModelOptionId(preferredReady.providerId, preferredReady.modelId)
    : null
  let defaultSelection: ModelFabricSelectionRef | null = preferredReady

  for (const provider of snapshot.providers) {
    byId.set(provider.id, provider)
    if (!isModelFabricProviderRunnable(provider)) {
      continue
    }
    const providerLabel = provider.label.trim() || provider.id
    for (const entry of provider.models) {
      const modelId = entry.id.trim()
      if (!modelId || entry.enabled === false) {
        continue
      }
      const optionId = formatPelagoDirectModelOptionId(provider.id, modelId)
      const isDefault = preferredOptionId ? optionId === preferredOptionId : models.length === 0
      if (!preferredOptionId && isDefault) {
        defaultSelection = { providerId: provider.id, modelId }
      }
      models.push({
        id: optionId,
        label: entry.displayName?.trim() || modelId,
        description: providerLabel,
        isDefault,
        efforts: []
      })
    }
  }

  for (const group of snapshot.routeGroups) {
    if (!isModelFabricRouteGroupRunnable(group, byId)) {
      continue
    }
    const optionId = formatPelagoDirectModelOptionId(PELAGO_ROUTE_GROUP_PROVIDER_ID, group.id)
    const isDefault = preferredOptionId ? optionId === preferredOptionId : models.length === 0
    if (!preferredOptionId && isDefault) {
      defaultSelection = { providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID, modelId: group.id }
    }
    models.push({
      id: optionId,
      label: group.label.trim() || group.id,
      description: `Route Group · ${group.strategy}`,
      isDefault,
      efforts: []
    })
  }

  const defaultModelId =
    (preferredOptionId && models.some((m) => m.id === preferredOptionId)
      ? preferredOptionId
      : null) ??
    models[0]?.id ??
    null
  return { models, defaultModelId, defaultSelection }
}

/** Zero-spawn in-process `AgentModelCatalogProbe` for Pelago Direct. */
export function createPelagoDirectModelCatalogProbe(): AgentModelCatalogProbe {
  const probe: AgentModelCatalogProbe = async () => {
    const { models, defaultModelId } = await listPelagoDirectModelOptions(
      readHostGlobalDefaultModelFabric()
    )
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
  globalDefaultModelFabric?: ModelFabricSelectionRef | null
}): Promise<{ selection: ModelFabricSelectionRef; explicit: boolean } | null> {
  const snapshot = await getHostModelFabricProviderStore()
    .listProviders()
    .catch(() => ({ providers: [], routeGroups: [] }))
  const ready = (sel: ModelFabricSelectionRef, requireListedModel = false): boolean =>
    isSelectionReady(sel, snapshot.providers, snapshot.routeGroups, { requireListedModel })

  const turnParsed = parsePelagoDirectModelOptionId(input.turnModelOption)
  if (turnParsed) {
    return ready(turnParsed) ? { selection: turnParsed, explicit: true } : null
  }
  const effectiveGlobalDefault = normalizePelagoDefaultModelFabric(
    input.globalDefaultModelFabric !== undefined
      ? input.globalDefaultModelFabric
      : readHostGlobalDefaultModelFabric()
  )
  const candidates: {
    sel: ModelFabricSelectionRef | null | undefined
    explicit: boolean
    requireListedModel?: boolean
  }[] = [
    { sel: parsePelagoDirectModelOptionId(input.explicitUserModelOption), explicit: true },
    { sel: input.recordModelFabric, explicit: true },
    { sel: input.botModelFabric, explicit: false },
    { sel: parsePelagoDirectModelOptionId(input.savedModelOption), explicit: true },
    { sel: effectiveGlobalDefault, explicit: false, requireListedModel: true }
  ]
  for (const c of candidates) {
    const normalized = normalizePelagoDefaultModelFabric(c.sel)
    if (normalized && ready(normalized, c.requireListedModel)) {
      return { selection: normalized, explicit: c.explicit }
    }
  }
  const { defaultSelection } = await listPelagoDirectModelOptions(effectiveGlobalDefault)
  return defaultSelection ? { selection: defaultSelection, explicit: false } : null
}

/** Single-pass read of ALL stored Model Fabric & IM Bridge secrets for shell sealing & scrubbing. */
export async function collectActiveModelFabricVaultSecrets(): Promise<string[]> {
  const combined = new Set<string>()
  for (const secret of [
    ...(await collectAllImBridgeVaultSecrets()),
    ...(await collectAllPelagoA2aVaultSecrets()),
    ...(await collectAllPelagoCredentialVaultSecrets())
  ]) {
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
