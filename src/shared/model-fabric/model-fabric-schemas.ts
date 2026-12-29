// Zod schemas, limits, and DTOs for Pelago Model Fabric providers, keys (metadata-only), and status.
import * as z from 'zod'
import type { SecretAtRestProtection } from '../secure-storage/secret-at-rest-protection'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_MODEL_TIERS,
  PelagoModelPricingSchema
} from '../ztc-bots/pelago-model-registry-schema'
import {
  MODEL_FABRIC_AUTH_MODES,
  MODEL_FABRIC_LEARNED_AUTH_MODES,
  MODEL_FABRIC_PRESET_IDS,
  MODEL_FABRIC_PROTOCOLS,
  isSafeModelFabricKeyId,
  isSafeModelFabricModelId,
  isSafeModelFabricProviderId
} from './model-fabric-identifiers'
import {
  MODEL_FABRIC_CACHE_AFFINITY_MODES,
  MODEL_FABRIC_KEY_STRATEGIES,
  MODEL_FABRIC_MAX_ROUTE_GROUPS,
  ModelFabricRouteGroupSchema,
  isReservedRouteGroupProviderId,
  type ModelFabricCacheAffinityMode,
  type ModelFabricKeyStrategy
} from './model-fabric-routing-schemas'
import { normalizeProviderBaseUrl } from './model-fabric-url-normalization'

export {
  MODEL_FABRIC_CACHE_AFFINITY_MODES,
  MODEL_FABRIC_KEY_STRATEGIES,
  MODEL_FABRIC_MAX_GROUP_TARGETS,
  MODEL_FABRIC_MAX_ROUTE_GROUPS,
  MODEL_FABRIC_ROUTE_STRATEGIES,
  ModelFabricRouteGroupSchema,
  ModelFabricRouteGroupTargetSchema,
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  isReservedRouteGroupProviderId,
  isRouteGroupSelection,
  resolveDefaultCacheAffinity,
  resolveEffectiveCacheAffinity,
  type ModelFabricCacheAffinityMode,
  type ModelFabricKeyStrategy,
  type ModelFabricRouteGroup,
  type ModelFabricRouteGroupTarget,
  type ModelFabricRouteStrategy,
  type ModelFabricUpsertRouteGroupInput
} from './model-fabric-routing-schemas'

export {
  MODEL_FABRIC_AUTH_MODES,
  MODEL_FABRIC_KEY_ID_RE,
  MODEL_FABRIC_LEARNED_AUTH_MODES,
  MODEL_FABRIC_PRESET_IDS,
  MODEL_FABRIC_PROTOCOLS,
  MODEL_FABRIC_PROVIDER_ID_RE,
  isSafeModelFabricKeyId,
  isSafeModelFabricProviderId,
  type ModelFabricAuthMode,
  type ModelFabricLearnedAuthMode,
  type ModelFabricPresetId,
  type ModelFabricProtocol
} from './model-fabric-identifiers'

export const MODEL_FABRIC_MAX_PROVIDERS = 64
export const MODEL_FABRIC_MAX_KEYS_PER_PROVIDER = 32
export const MODEL_FABRIC_MAX_MODELS_PER_PROVIDER = 500
export const MODEL_FABRIC_MAX_KEY_LENGTH = 4096
export const MODEL_FABRIC_MAX_LABEL_LENGTH = 80
export const MODEL_FABRIC_MAX_MODEL_ID_LENGTH = 256
export const MODEL_FABRIC_DEFAULT_COOLDOWN_MS = 60_000
export const MODEL_FABRIC_MAX_COOLDOWN_MS = 3_600_000
export const MODEL_FABRIC_DEFAULT_MAX_ATTEMPTS = 3
export const MODEL_FABRIC_DEFAULT_USD_TO_CNY_RATE = 7.25

const CONTROL_CHAR_RE = /\p{Cc}/u
const INTERNAL_WHITESPACE_RE = /\s/

const SafeText = (min: number, max: number) =>
  z
    .string()
    .refine((value) => !CONTROL_CHAR_RE.test(value), 'Control characters are not allowed.')
    .transform((value) => value.trim())
    .refine((value) => value.length >= min && value.length <= max, `Length must be ${min}..${max}.`)

const ProviderIdField = () => z.string().refine(isSafeModelFabricProviderId, 'Invalid provider ID.')

const KeyIdField = () => z.string().refine(isSafeModelFabricKeyId, 'Invalid key ID.')

/** Metadata-only representation of a stored API key; raw secrets live solely in the encrypted vault. */
export const ModelFabricKeyMetaSchema = lazyZodSchema(() =>
  z.strictObject({
    keyId: KeyIdField(),
    label: SafeText(1, MODEL_FABRIC_MAX_LABEL_LENGTH),
    maskedTail: SafeText(1, 24),
    enabled: z.boolean(),
    order: z
      .number()
      .int()
      .min(0)
      .max(MODEL_FABRIC_MAX_KEYS_PER_PROVIDER - 1),
    addedAt: z.number().finite().nonnegative()
  })
)
export type ModelFabricKeyMeta = z.infer<typeof ModelFabricKeyMetaSchema>

export const ModelFabricModelEntrySchema = lazyZodSchema(() =>
  z.strictObject({
    id: SafeText(1, MODEL_FABRIC_MAX_MODEL_ID_LENGTH).refine(
      isSafeModelFabricModelId,
      'Invalid model ID.'
    ),
    displayName: SafeText(1, MODEL_FABRIC_MAX_LABEL_LENGTH).optional(),
    tier: z.enum(PELAGO_MODEL_TIERS).optional(),
    specialties: z.array(z.enum(PELAGO_MODEL_SPECIALTIES)).max(8).optional(),
    pricing: PelagoModelPricingSchema.optional(),
    contextWindow: z.number().int().positive().max(10_000_000).optional(),
    supportsTools: z.boolean().optional(),
    supportsVision: z.boolean().optional(),
    supportsVisionSource: z.enum(['user', 'probe']).optional(),
    discovered: z.boolean().optional(),
    isRouteGroup: z.boolean().optional(),
    enabled: z.boolean().optional()
  })
)
export type ModelFabricModelEntry = z.infer<typeof ModelFabricModelEntrySchema>

export const ModelFabricFailoverSchema = lazyZodSchema(() =>
  z.strictObject({
    cooldownMs: z.number().int().min(1_000).max(MODEL_FABRIC_MAX_COOLDOWN_MS),
    maxAttempts: z.number().int().min(1).max(MODEL_FABRIC_MAX_KEYS_PER_PROVIDER)
  })
)
export type ModelFabricFailover = z.infer<typeof ModelFabricFailoverSchema>

export const ModelFabricProviderSchema = lazyZodSchema(() =>
  z
    .strictObject({
      id: ProviderIdField(),
      label: SafeText(1, MODEL_FABRIC_MAX_LABEL_LENGTH),
      presetId: z.enum(MODEL_FABRIC_PRESET_IDS),
      protocol: z.enum(MODEL_FABRIC_PROTOCOLS),
      baseUrl: SafeText(1, 2048),
      authHeaderMode: z.enum(MODEL_FABRIC_AUTH_MODES),
      learnedAuthHeader: z.enum(MODEL_FABRIC_LEARNED_AUTH_MODES).optional(),
      enabled: z.boolean(),
      keys: z.array(ModelFabricKeyMetaSchema).max(MODEL_FABRIC_MAX_KEYS_PER_PROVIDER),
      models: z.array(ModelFabricModelEntrySchema).max(MODEL_FABRIC_MAX_MODELS_PER_PROVIDER),
      failover: ModelFabricFailoverSchema,
      keyStrategy: z.enum(MODEL_FABRIC_KEY_STRATEGIES).optional(),
      cacheAffinity: z.enum(MODEL_FABRIC_CACHE_AFFINITY_MODES).optional(),
      allowPrivateNetwork: z.boolean().optional(),
      createdAt: z.number().finite().nonnegative(),
      updatedAt: z.number().finite().nonnegative(),
      lastSyncedAt: z.number().finite().nonnegative().optional()
    })
    .refine(
      (provider) => !isReservedRouteGroupProviderId(provider.id),
      'Provider ID cannot use reserved identifier "pelago-group".'
    )
    .refine((provider) => {
      const res = normalizeProviderBaseUrl(provider.baseUrl, provider.protocol)
      return res.ok && res.normalized === provider.baseUrl
    }, 'Provider baseUrl must be a valid canonical normalized http(s) URL.')
    .refine(
      (provider) => provider.authHeaderMode === 'auto' || provider.learnedAuthHeader === undefined,
      'learnedAuthHeader is only valid when authHeaderMode is "auto".'
    )
    .refine((provider) => {
      const seen = new Set<string>()
      for (const key of provider.keys) {
        if (seen.has(key.keyId)) {
          return false
        }
        seen.add(key.keyId)
      }
      return true
    }, 'Provider key IDs must be unique.')
    .refine((provider) => {
      const seen = new Set<string>()
      for (const model of provider.models) {
        const folded = model.id.trim().toLowerCase()
        if (seen.has(folded)) {
          return false
        }
        seen.add(folded)
      }
      return true
    }, 'Provider model IDs must be unique (case-insensitive).')
)
export type ModelFabricProvider = z.infer<typeof ModelFabricProviderSchema>

export const ModelFabricProvidersFileSchema = lazyZodSchema(() =>
  z
    .strictObject({
      version: z.literal(1),
      providers: z.array(ModelFabricProviderSchema).max(MODEL_FABRIC_MAX_PROVIDERS),
      routeGroups: z
        .array(ModelFabricRouteGroupSchema)
        .max(MODEL_FABRIC_MAX_ROUTE_GROUPS)
        .optional()
    })
    .refine((file) => {
      const seen = new Set<string>()
      for (const provider of file.providers) {
        if (seen.has(provider.id)) {
          return false
        }
        seen.add(provider.id)
      }
      return true
    }, 'Provider IDs must be unique.')
    .refine((file) => {
      const seen = new Set<string>()
      for (const group of file.routeGroups ?? []) {
        if (seen.has(group.id)) {
          return false
        }
        seen.add(group.id)
      }
      return true
    }, 'Route group IDs must be unique.')
)
export type ModelFabricProvidersFile = z.infer<typeof ModelFabricProvidersFileSchema>

export const ModelFabricSelectionSchema = lazyZodSchema(() =>
  z.strictObject({
    providerId: ProviderIdField(),
    modelId: z.string().refine(isSafeModelFabricModelId, 'Invalid model ID.')
  })
)
export type ModelFabricSelection = z.infer<typeof ModelFabricSelectionSchema>

export type ModelFabricUpsertProviderInput = {
  id: string
  label: string
  presetId: (typeof MODEL_FABRIC_PRESET_IDS)[number]
  protocol: (typeof MODEL_FABRIC_PROTOCOLS)[number]
  baseUrl: string
  authHeaderMode?: (typeof MODEL_FABRIC_AUTH_MODES)[number]
  enabled?: boolean
  models?: ModelFabricModelEntry[]
  failover?: Partial<ModelFabricFailover>
  keyStrategy?: ModelFabricKeyStrategy | null
  cacheAffinity?: ModelFabricCacheAffinityMode | null
  allowPrivateNetwork?: boolean
  /** Explicitly required to atomically purge saved vault keys when changing origin, protocol, authHeaderMode, or enabling allowPrivateNetwork. */
  resetKeysOnOriginChange?: boolean
}

export type ModelFabricGatewayStatus = {
  listening: boolean
  enabledProviderCount: number
  totalProviderCount: number
  inUseBotCount: number
  inUseByProvider: Record<string, number>
  recoveredFromBackup: boolean
  recoveryReason?: string
  keyVaultProtection: SecretAtRestProtection | null
}

export type ModelFabricProbeResult = {
  ok: boolean
  normalizedBaseUrl: string
  statusCode?: number
  latencyMs: number
  discoveredModels: ModelFabricModelEntry[]
  learnedAuthHeader?: (typeof MODEL_FABRIC_LEARNED_AUTH_MODES)[number]
  error?: string
}

/** Returns a surrogate-safe masked suffix (`••••abcd`) without exposing short keys. */
export function maskApiKeyTail(secret: string): string {
  const codePoints = [...secret.trim()]
  if (codePoints.length <= 8) {
    return '••••'
  }
  return `••••${codePoints.slice(-4).join('')}`
}

/** Converts CNY per 1M tokens to USD per 1M tokens (bounded, finite, never `-0`). */
export function cnyPer1MToUsd(
  cny: number,
  usdToCnyRate: number = MODEL_FABRIC_DEFAULT_USD_TO_CNY_RATE
): number {
  if (!Number.isFinite(cny) || cny <= 0 || !Number.isFinite(usdToCnyRate) || usdToCnyRate <= 0) {
    return 0
  }
  const usd = Math.round((cny / usdToCnyRate) * 10_000) / 10_000
  if (!Number.isFinite(usd) || usd <= 0) {
    return 0
  }
  return Math.min(usd, 10_000)
}

/** Validates an incoming raw API key secret before vault encryption (checks control chars before trim). */
export function validateRawApiKey(secret: string): string | null {
  if (secret.length > MODEL_FABRIC_MAX_KEY_LENGTH + 256) {
    return `API key exceeds ${MODEL_FABRIC_MAX_KEY_LENGTH} characters.`
  }
  if (CONTROL_CHAR_RE.test(secret)) {
    return 'API key cannot contain control characters or newlines.'
  }
  const trimmed = secret.trim()
  if (!trimmed) {
    return 'API key cannot be empty.'
  }
  if (trimmed.length > MODEL_FABRIC_MAX_KEY_LENGTH) {
    return `API key exceeds ${MODEL_FABRIC_MAX_KEY_LENGTH} characters.`
  }
  if (INTERNAL_WHITESPACE_RE.test(trimmed)) {
    return 'API key cannot contain whitespace.'
  }
  return null
}
