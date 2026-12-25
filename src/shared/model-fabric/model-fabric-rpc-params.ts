// Strict Zod RPC parameter schemas for `pelago.modelFabric.*` methods (ownerOnly on mutations/probes).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  MODEL_FABRIC_AUTH_MODES,
  MODEL_FABRIC_CACHE_AFFINITY_MODES,
  MODEL_FABRIC_KEY_STRATEGIES,
  MODEL_FABRIC_MAX_COOLDOWN_MS,
  MODEL_FABRIC_MAX_GROUP_TARGETS,
  MODEL_FABRIC_MAX_KEYS_PER_PROVIDER,
  MODEL_FABRIC_MAX_KEY_LENGTH,
  MODEL_FABRIC_MAX_LABEL_LENGTH,
  MODEL_FABRIC_MAX_MODELS_PER_PROVIDER,
  MODEL_FABRIC_PRESET_IDS,
  MODEL_FABRIC_PROTOCOLS,
  MODEL_FABRIC_ROUTE_STRATEGIES,
  ModelFabricModelEntrySchema,
  ModelFabricRouteGroupTargetSchema,
  isReservedRouteGroupProviderId,
  isSafeModelFabricKeyId,
  isSafeModelFabricProviderId,
  validateRawApiKey
} from './model-fabric-schemas'

const CONTROL_CHAR_RE = /\p{Cc}/u

const ProviderIdParam = () =>
  z.string().refine(isSafeModelFabricProviderId, 'Invalid Model Routing Center provider ID.')

const KeyIdParam = () =>
  z.string().refine(isSafeModelFabricKeyId, 'Invalid Model Routing Center key ID.')

const SafeLabelParam = () =>
  z
    .string()
    .refine((v) => !CONTROL_CHAR_RE.test(v), 'Control characters are not allowed.')
    .transform((v) => v.trim())
    .refine(
      (v) => v.length >= 1 && v.length <= MODEL_FABRIC_MAX_LABEL_LENGTH,
      'Invalid label length.'
    )

const RawSecretParam = () =>
  z
    .string()
    .min(1)
    .max(MODEL_FABRIC_MAX_KEY_LENGTH)
    .superRefine((v, ctx) => {
      const err = validateRawApiKey(v)
      if (err) {
        ctx.addIssue({ code: 'custom', message: err })
      }
    })

export const PelagoModelFabricListParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoModelFabricStatusParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoModelFabricUpsertProviderParams = lazyZodSchema(() =>
  z.strictObject({
    id: ProviderIdParam().refine(
      (id) => !isReservedRouteGroupProviderId(id),
      'Provider ID cannot use reserved identifier "pelago-group".'
    ),
    label: SafeLabelParam(),
    presetId: z.enum(MODEL_FABRIC_PRESET_IDS),
    protocol: z.enum(MODEL_FABRIC_PROTOCOLS),
    baseUrl: z
      .string()
      .min(1)
      .max(2048)
      .refine((v) => !CONTROL_CHAR_RE.test(v), 'Base URL cannot contain control characters.'),
    authHeaderMode: z.enum(MODEL_FABRIC_AUTH_MODES).optional(),
    enabled: z.boolean().optional(),
    models: z
      .array(ModelFabricModelEntrySchema)
      .max(MODEL_FABRIC_MAX_MODELS_PER_PROVIDER)
      .optional(),
    failover: z
      .strictObject({
        cooldownMs: z.number().int().min(1_000).max(MODEL_FABRIC_MAX_COOLDOWN_MS).optional(),
        maxAttempts: z.number().int().min(1).max(MODEL_FABRIC_MAX_KEYS_PER_PROVIDER).optional()
      })
      .optional(),
    keyStrategy: z.enum(MODEL_FABRIC_KEY_STRATEGIES).nullable().optional(),
    cacheAffinity: z.enum(MODEL_FABRIC_CACHE_AFFINITY_MODES).nullable().optional(),
    allowPrivateNetwork: z.boolean().optional(),
    resetKeysOnOriginChange: z.boolean().optional()
  })
)

export const PelagoModelFabricDeleteProviderParams = lazyZodSchema(() =>
  z.strictObject({ providerId: ProviderIdParam() })
)

export const PelagoModelFabricAddKeyParams = lazyZodSchema(() =>
  z.strictObject({
    providerId: ProviderIdParam(),
    label: z
      .string()
      .max(MODEL_FABRIC_MAX_LABEL_LENGTH)
      .refine((v) => !CONTROL_CHAR_RE.test(v), 'Control characters are not allowed.')
      .optional(),
    secret: RawSecretParam(),
    enabled: z.boolean().optional()
  })
)

export const PelagoModelFabricUpdateKeyParams = lazyZodSchema(() =>
  z.strictObject({
    providerId: ProviderIdParam(),
    keyId: KeyIdParam(),
    label: SafeLabelParam().optional(),
    secret: RawSecretParam().optional(),
    enabled: z.boolean().optional()
  })
)

export const PelagoModelFabricReorderKeysParams = lazyZodSchema(() =>
  z.strictObject({
    providerId: ProviderIdParam(),
    orderedKeyIds: z.array(KeyIdParam()).max(MODEL_FABRIC_MAX_KEYS_PER_PROVIDER)
  })
)

export const PelagoModelFabricRemoveKeyParams = lazyZodSchema(() =>
  z.strictObject({
    providerId: ProviderIdParam(),
    keyId: KeyIdParam()
  })
)

export const PelagoModelFabricProbeProviderParams = lazyZodSchema(() =>
  z.strictObject({
    providerId: ProviderIdParam().optional(),
    presetId: z.enum(MODEL_FABRIC_PRESET_IDS).optional(),
    protocol: z.enum(MODEL_FABRIC_PROTOCOLS).optional(),
    baseUrl: z
      .string()
      .min(1)
      .max(2048)
      .refine((v) => !CONTROL_CHAR_RE.test(v), 'Base URL cannot contain control characters.')
      .optional(),
    authHeaderMode: z.enum(MODEL_FABRIC_AUTH_MODES).optional(),
    apiKey: RawSecretParam().optional(),
    allowPrivateNetwork: z.boolean().optional()
  })
)

export const PelagoModelFabricSyncModelsParams = lazyZodSchema(() =>
  z.strictObject({ providerId: ProviderIdParam() })
)

export const PelagoModelFabricReplaceModelsParams = lazyZodSchema(() =>
  z.strictObject({
    providerId: ProviderIdParam(),
    models: z.array(ModelFabricModelEntrySchema).max(MODEL_FABRIC_MAX_MODELS_PER_PROVIDER)
  })
)

export const PelagoModelFabricDetectLocalMagpieParams = lazyZodSchema(() =>
  z.strictObject({
    port: z.number().int().min(1).max(65_535).optional(),
    apiKey: RawSecretParam().optional()
  })
)

export const PelagoModelFabricUpsertRouteGroupParams = lazyZodSchema(() =>
  z
    .strictObject({
      id: ProviderIdParam().refine(
        (id) => !isReservedRouteGroupProviderId(id),
        'Route group ID cannot use reserved identifier "pelago-group".'
      ),
      label: SafeLabelParam(),
      strategy: z.enum(MODEL_FABRIC_ROUTE_STRATEGIES),
      cacheAffinity: z.enum(MODEL_FABRIC_CACHE_AFFINITY_MODES).nullable().optional(),
      targets: z
        .array(ModelFabricRouteGroupTargetSchema)
        .min(1)
        .max(MODEL_FABRIC_MAX_GROUP_TARGETS),
      enabled: z.boolean().optional()
    })
    .refine((group) => {
      const seen = new Set<string>()
      for (const t of group.targets) {
        const key = `${t.providerId}\0${t.modelId.trim().toLowerCase()}`
        if (seen.has(key)) {
          return false
        }
        seen.add(key)
      }
      return true
    }, 'Route group targets must be unique (providerId + modelId).')
)

export const PelagoModelFabricDeleteRouteGroupParams = lazyZodSchema(() =>
  z.strictObject({ groupId: ProviderIdParam() })
)
