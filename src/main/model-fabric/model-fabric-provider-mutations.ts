// Pure immutable state builders and validation transitions for Model Fabric provider records.
import {
  getModelFabricPreset,
  resolvePresetProtocolDefaults
} from '../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_DEFAULT_COOLDOWN_MS,
  MODEL_FABRIC_DEFAULT_MAX_ATTEMPTS,
  MODEL_FABRIC_MAX_KEYS_PER_PROVIDER,
  MODEL_FABRIC_MAX_MODELS_PER_PROVIDER,
  MODEL_FABRIC_MAX_PROVIDERS,
  ModelFabricKeyMetaSchema,
  ModelFabricModelEntrySchema,
  ModelFabricProviderSchema,
  ModelFabricProvidersFileSchema,
  isReservedRouteGroupProviderId,
  maskApiKeyTail,
  type ModelFabricKeyMeta,
  type ModelFabricModelEntry,
  type ModelFabricProvider,
  type ModelFabricProvidersFile,
  type ModelFabricRouteGroup,
  type ModelFabricUpsertProviderInput
} from '../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../shared/model-fabric/model-fabric-url-normalization'

export function normalizeKeyOrder(keys: readonly ModelFabricKeyMeta[]): ModelFabricKeyMeta[] {
  return [...keys]
    .sort((a, b) => a.order - b.order || a.addedAt - b.addedAt)
    .map((entry, idx) => ({ ...entry, order: idx }))
}

export function requireProviderIndex(
  providers: readonly ModelFabricProvider[],
  id: string
): number {
  const idx = providers.findIndex((entry) => entry.id === id)
  if (idx === -1) {
    throw new Error(`Provider "${id}" not found.`)
  }
  return idx
}

export type ProviderKeyOriginBindingCheck = {
  requiresKeyReset: boolean; reasons: string[]; previousOrigin: string | null; nextOrigin: string | null
}

function originOfUrl(rawUrl: string): string | null {
  try { return new URL(rawUrl).origin.toLowerCase() } catch { return null }
}

/** Detects endpoint/auth/network changes that must NEVER silently migrate existing saved API keys. */
export function inspectProviderKeyOriginBinding(
  existing: ModelFabricProvider | null,
  next: { baseUrl: string; protocol: ModelFabricProvider['protocol']; authHeaderMode: ModelFabricProvider['authHeaderMode']; allowPrivateNetwork: boolean }
): ProviderKeyOriginBindingCheck {
  const nextOrigin = originOfUrl(next.baseUrl)
  if (!existing) { return { requiresKeyReset: false, reasons: [], previousOrigin: null, nextOrigin } }
  const previousOrigin = originOfUrl(existing.baseUrl)
  const reasons: string[] = []
  if (previousOrigin !== nextOrigin) { reasons.push('origin_changed') }
  if (existing.protocol !== next.protocol) { reasons.push('protocol_changed') }
  if (existing.authHeaderMode !== next.authHeaderMode) { reasons.push('auth_header_mode_changed') }
  if (existing.allowPrivateNetwork !== true && next.allowPrivateNetwork === true) { reasons.push('allow_private_network_enabled') }
  return { requiresKeyReset: existing.keys.length > 0 && reasons.length > 0, reasons, previousOrigin, nextOrigin }
}

export function buildUpsertedProviderList(
  providers: readonly ModelFabricProvider[],
  input: ModelFabricUpsertProviderInput,
  now: number = Date.now()
): {
  next: ModelFabricProvider[]
  record: ModelFabricProvider
  keysClearedForOriginChange: boolean
  originChangeReasons: string[]
} {
  if (isReservedRouteGroupProviderId(input.id)) {
    throw new Error('Provider ID cannot use reserved identifier "pelago-group".')
  }
  const normalized = normalizeProviderBaseUrl(input.baseUrl, input.protocol)
  if (!normalized.ok) {
    throw new Error(normalized.reason)
  }
  const existingIdx = providers.findIndex((entry) => entry.id === input.id)
  const existing = existingIdx !== -1 ? providers[existingIdx]! : null
  if (!existing && providers.length >= MODEL_FABRIC_MAX_PROVIDERS) {
    throw new Error(`At most ${MODEL_FABRIC_MAX_PROVIDERS} providers are supported.`)
  }
  const preset = getModelFabricPreset(input.presetId)
  const presetDefaults = resolvePresetProtocolDefaults(preset, input.protocol)
  const authHeaderMode =
    input.authHeaderMode ?? existing?.authHeaderMode ?? presetDefaults.authHeaderMode
  const nextAllowPrivateNetwork =
    input.allowPrivateNetwork !== undefined
      ? input.allowPrivateNetwork
      : existing?.allowPrivateNetwork === true
  const originBinding = inspectProviderKeyOriginBinding(existing, {
    baseUrl: normalized.normalized,
    protocol: input.protocol,
    authHeaderMode,
    allowPrivateNetwork: nextAllowPrivateNetwork
  })
  if (originBinding.requiresKeyReset && input.resetKeysOnOriginChange !== true) {
    throw new Error(
      `Refusing to migrate saved API keys across changed endpoint target (${originBinding.reasons.join(', ')}). Remove existing API keys first or pass resetKeysOnOriginChange: true to clear saved keys.`
    )
  }
  const keysClearedForOriginChange =
    originBinding.requiresKeyReset && input.resetKeysOnOriginChange === true
  const keepLearned =
    !keysClearedForOriginChange &&
    existing?.learnedAuthHeader !== undefined &&
    authHeaderMode === 'auto' &&
    existing.baseUrl === normalized.normalized &&
    existing.protocol === input.protocol

  const candidate: ModelFabricProvider = {
    id: input.id,
    label: input.label.trim(),
    presetId: input.presetId,
    protocol: input.protocol,
    baseUrl: normalized.normalized,
    authHeaderMode,
    ...(keepLearned ? { learnedAuthHeader: existing.learnedAuthHeader } : {}),
    enabled: input.enabled ?? existing?.enabled ?? true,
    keys: existing && !keysClearedForOriginChange ? normalizeKeyOrder(existing.keys) : [],
    models: input.models ?? existing?.models ?? [],
    failover: {
      cooldownMs:
        input.failover?.cooldownMs ??
        existing?.failover.cooldownMs ??
        MODEL_FABRIC_DEFAULT_COOLDOWN_MS,
      maxAttempts:
        input.failover?.maxAttempts ??
        existing?.failover.maxAttempts ??
        MODEL_FABRIC_DEFAULT_MAX_ATTEMPTS
    },
    ...(input.keyStrategy === null
      ? {}
      : input.keyStrategy !== undefined
        ? { keyStrategy: input.keyStrategy }
        : existing?.keyStrategy !== undefined
          ? { keyStrategy: existing.keyStrategy }
          : {}),
    ...(input.cacheAffinity === null
      ? {}
      : input.cacheAffinity !== undefined
        ? { cacheAffinity: input.cacheAffinity }
        : existing?.cacheAffinity !== undefined
          ? { cacheAffinity: existing.cacheAffinity }
          : {}),
    ...(input.allowPrivateNetwork !== undefined
      ? { allowPrivateNetwork: input.allowPrivateNetwork }
      : existing?.allowPrivateNetwork !== undefined
        ? { allowPrivateNetwork: existing.allowPrivateNetwork }
        : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    ...(existing?.lastSyncedAt !== undefined ? { lastSyncedAt: existing.lastSyncedAt } : {})
  }

  const checked = ModelFabricProviderSchema.safeParse(candidate)
  if (!checked.success) {
    throw new Error(checked.error.issues[0]?.message ?? 'Invalid provider configuration.')
  }
  const next = [...providers]
  if (existingIdx !== -1) { next[existingIdx] = checked.data } else { next.push(checked.data) }
  return { next, record: checked.data, keysClearedForOriginChange, originChangeReasons: originBinding.reasons }
}

export function reorderKeyMetadata(
  keys: readonly ModelFabricKeyMeta[],
  orderedKeyIds: readonly string[]
): ModelFabricKeyMeta[] {
  const byId = new Map(keys.map((entry) => [entry.keyId, entry]))
  const reordered: ModelFabricKeyMeta[] = []
  const seen = new Set<string>()
  for (const id of orderedKeyIds) {
    const entry = byId.get(id)
    if (entry && !seen.has(id)) {
      seen.add(id)
      reordered.push({ ...entry, order: reordered.length })
    }
  }
  for (const entry of normalizeKeyOrder(keys)) {
    if (!seen.has(entry.keyId)) {
      reordered.push({ ...entry, order: reordered.length })
    }
  }
  return reordered
}

export function validateUniqueModelEntries(
  models: readonly ModelFabricModelEntry[]
): ModelFabricModelEntry[] {
  if (models.length > MODEL_FABRIC_MAX_MODELS_PER_PROVIDER) {
    throw new Error(`At most ${MODEL_FABRIC_MAX_MODELS_PER_PROVIDER} models per provider.`)
  }
  const validated: ModelFabricModelEntry[] = []
  const seen = new Set<string>()
  for (const entry of models) {
    const checked = ModelFabricModelEntrySchema.safeParse(entry)
    if (!checked.success) {
      throw new Error(checked.error.issues[0]?.message ?? 'Invalid model entry.')
    }
    const folded = checked.data.id.trim().toLowerCase()
    if (seen.has(folded)) {
      throw new Error(`Duplicate model ID "${checked.data.id}" (case-insensitive).`)
    }
    seen.add(folded)
    validated.push(checked.data)
  }
  return validated
}

export function parseProvidersFileList(
  providers: ModelFabricProvider[],
  routeGroups?: ModelFabricRouteGroup[]
): ModelFabricProvidersFile {
  const payload =
    routeGroups && routeGroups.length > 0
      ? { version: 1 as const, providers, routeGroups }
      : { version: 1 as const, providers }
  const checked = ModelFabricProvidersFileSchema.safeParse(payload)
  if (!checked.success) {
    throw new Error(checked.error.issues[0]?.message ?? 'Invalid Model Routing Center providers file.')
  }
  return checked.data
}

export function buildAddedKeyList(
  providers: readonly ModelFabricProvider[],
  providerId: string,
  keyId: string,
  input: { label: string; secret: string; enabled?: boolean },
  now: number = Date.now()
): { next: ModelFabricProvider[]; updated: ModelFabricProvider } {
  const idx = requireProviderIndex(providers, providerId)
  const current = providers[idx]!
  if (current.keys.length >= MODEL_FABRIC_MAX_KEYS_PER_PROVIDER) {
    throw new Error(`At most ${MODEL_FABRIC_MAX_KEYS_PER_PROVIDER} keys per provider.`)
  }
  const metaCheck = ModelFabricKeyMetaSchema.safeParse({
    keyId,
    label: input.label.trim() ? input.label : `Key ${current.keys.length + 1}`,
    maskedTail: maskApiKeyTail(input.secret),
    enabled: input.enabled ?? true,
    order: current.keys.length,
    addedAt: now
  })
  if (!metaCheck.success) {
    throw new Error(metaCheck.error.issues[0]?.message ?? 'Invalid key metadata.')
  }
  const updated: ModelFabricProvider = {
    ...current,
    keys: normalizeKeyOrder([...current.keys, metaCheck.data]),
    updatedAt: now
  }
  const next = [...providers]
  next[idx] = updated
  parseProvidersFileList(next)
  return { next, updated }
}

export function buildUpdatedKeyList(
  providers: readonly ModelFabricProvider[],
  providerId: string,
  keyId: string,
  patch: { label?: string; secret?: string; enabled?: boolean },
  now: number = Date.now()
): { next: ModelFabricProvider[]; updated: ModelFabricProvider } {
  const idx = requireProviderIndex(providers, providerId)
  const current = providers[idx]!
  const keyIdx = current.keys.findIndex((entry) => entry.keyId === keyId)
  if (keyIdx === -1) {
    throw new Error(`Key "${keyId}" not found on provider "${providerId}".`)
  }
  const existingKey = current.keys[keyIdx]!
  const metaCheck = ModelFabricKeyMetaSchema.safeParse({
    ...existingKey,
    label: patch.label !== undefined ? patch.label : existingKey.label,
    maskedTail: patch.secret !== undefined ? maskApiKeyTail(patch.secret) : existingKey.maskedTail,
    enabled: patch.enabled !== undefined ? patch.enabled : existingKey.enabled
  })
  if (!metaCheck.success) {
    throw new Error(metaCheck.error.issues[0]?.message ?? 'Invalid key metadata.')
  }
  const keys = [...current.keys]
  keys[keyIdx] = metaCheck.data
  const updated: ModelFabricProvider = { ...current, keys, updatedAt: now }
  const next = [...providers]
  next[idx] = updated
  parseProvidersFileList(next)
  return { next, updated }
}
