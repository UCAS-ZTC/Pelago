// In-memory Model Fabric catalog probe, readiness check & selection resolver for Pelago Direct.
import type { AgentSessionOptionChoice } from '../../shared/agent-session/agent-session-wire'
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
import type { AgentModelCatalogProbe } from '../native-chat/agent-model-catalog/agent-model-catalog-discovery'
import { applyPelagoDirectModelVisionFlags } from './pelago-direct-image-input'

export { collectActiveModelFabricVaultSecrets } from './pelago-direct-vault-secrets'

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
  options?: { requireListedModel?: boolean; requireListedIfCataloged?: boolean }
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
  if (options?.requireListedModel || (options?.requireListedIfCataloged && provider.models.length > 0)) {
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

const STANDARD_REASONING_EFFORTS: AgentSessionOptionChoice[] = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' }
]

const EXTENDED_REASONING_EFFORTS: AgentSessionOptionChoice[] = [
  ...STANDARD_REASONING_EFFORTS,
  { value: 'max', label: 'Max' }
]

const CLAUDE_THINKING_RE = /claude-(?:opus-4|sonnet-4|3[.-]7)/i
const GENERAL_REASONING_RE =
  /(?:^|[/:_-])(?:o1|o3|o4|gpt-5|gemini-(?:2\.5|3)|deepseek-r1|deepseek-reasoner|qwq|reasoner|thinking)(?:$|[.:_-])/i

/** Infers supported reasoning effort levels for reasoning-capable Model Fabric models. */
export function inferPelagoDirectModelEfforts(modelId: string): {
  efforts: AgentSessionOptionChoice[]
  defaultEffort?: string
} {
  const trimmed = modelId.trim()
  if (!trimmed) {
    return { efforts: [] }
  }
  if (CLAUDE_THINKING_RE.test(trimmed)) {
    return { efforts: EXTENDED_REASONING_EFFORTS.map((e) => ({ ...e })), defaultEffort: 'medium' }
  }
  if (GENERAL_REASONING_RE.test(trimmed)) {
    return { efforts: STANDARD_REASONING_EFFORTS.map((e) => ({ ...e })), defaultEffort: 'medium' }
  }
  return { efforts: [] }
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
    isSelectionReady(normalizedPreferred, snapshot.providers, snapshot.routeGroups, { requireListedModel: true })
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
      const effortMeta = inferPelagoDirectModelEfforts(modelId)
      models.push({
        id: optionId,
        label: entry.displayName?.trim() || modelId,
        description: providerLabel,
        isDefault,
        efforts: effortMeta.efforts,
        ...(effortMeta.defaultEffort ? { defaultEffort: effortMeta.defaultEffort } : {})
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

  applyPelagoDirectModelVisionFlags(models, snapshot)
  const defaultModelId =
    (preferredOptionId && models.some((m) => m.id === preferredOptionId) ? preferredOptionId : null) ??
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

/** Resolves session-level persisted/in-memory model pick inputs for Pelago Direct selection. */
export function resolvePelagoDirectSessionModelChoice(input: {
  userPickedModel: boolean
  userPickedAtRecordModel?: string
  selectedModel?: string
  record?: { options?: Readonly<Record<string, string>> } | null
}): { explicitUserModelOption?: string; savedModelOption?: string } {
  const persisted = input.record?.options?.model?.trim() || undefined
  const explicitUserModelOption = input.userPickedModel
    ? persisted && persisted !== input.userPickedAtRecordModel
      ? persisted
      : input.selectedModel?.trim() || persisted
    : undefined
  const savedModelOption =
    explicitUserModelOption ??
    persisted ??
    (input.record ? undefined : input.selectedModel?.trim() || undefined)
  return { explicitUserModelOption, savedModelOption }
}

export type PelagoDirectResolvedSelection = {
  selection: ModelFabricSelectionRef
  explicit: boolean
  /** The model picked for this chat or employee, when it cannot run and `selection` stands in for it. */
  passedOver?: ModelFabricSelectionRef
}

/** Resolves the active Model Fabric selection with deterministic precedence, skipping disabled stale refs. */
export async function resolvePelagoDirectSelection(input: {
  turnModelOption?: string
  explicitUserModelOption?: string
  recordModelFabric?: ModelFabricSelectionRef | null
  botModelFabric?: ModelFabricSelectionRef | null
  savedModelOption?: string
  globalDefaultModelFabric?: ModelFabricSelectionRef | null
}): Promise<PelagoDirectResolvedSelection | null> {
  const snapshot = await getHostModelFabricProviderStore()
    .listProviders()
    .catch(() => ({ providers: [], routeGroups: [] }))
  const ready = (
    sel: ModelFabricSelectionRef,
    opts?: { requireListedModel?: boolean; requireListedIfCataloged?: boolean }
  ): boolean => isSelectionReady(sel, snapshot.providers, snapshot.routeGroups, opts)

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
    requireListedIfCataloged?: boolean
  }[] = [
    { sel: parsePelagoDirectModelOptionId(input.explicitUserModelOption), explicit: true },
    {
      sel: parsePelagoDirectModelOptionId(input.savedModelOption),
      explicit: true,
      requireListedIfCataloged: true
    },
    { sel: input.recordModelFabric, explicit: true },
    { sel: input.botModelFabric, explicit: false },
    { sel: effectiveGlobalDefault, explicit: false, requireListedModel: true }
  ]
  let passedOver: { passedOver?: ModelFabricSelectionRef } = {}
  for (const c of candidates) {
    const normalized = normalizePelagoDefaultModelFabric(c.sel)
    if (
      normalized &&
      ready(normalized, {
        requireListedModel: c.requireListedModel,
        requireListedIfCataloged: c.requireListedIfCataloged
      })
    ) {
      return { selection: normalized, explicit: c.explicit, ...passedOver }
    }
    if (normalized && !passedOver.passedOver && c.sel !== effectiveGlobalDefault) {
      passedOver = { passedOver: normalized }
    }
  }
  const { defaultSelection } = await listPelagoDirectModelOptions(effectiveGlobalDefault)
  return defaultSelection ? { selection: defaultSelection, explicit: false, ...passedOver } : null
}
