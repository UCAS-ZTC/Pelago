// Zero-key allowlisted Model Fabric provider placeholder schema for `.pelago.json` company snapshots.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  MODEL_FABRIC_AUTH_MODES,
  MODEL_FABRIC_CACHE_AFFINITY_MODES,
  MODEL_FABRIC_KEY_STRATEGIES,
  MODEL_FABRIC_MAX_GROUP_TARGETS,
  MODEL_FABRIC_MAX_MODELS_PER_PROVIDER,
  MODEL_FABRIC_PRESET_IDS,
  MODEL_FABRIC_PROTOCOLS,
  MODEL_FABRIC_ROUTE_STRATEGIES,
  ModelFabricFailoverSchema,
  ModelFabricModelEntrySchema,
  ModelFabricRouteGroupTargetSchema,
  isReservedRouteGroupProviderId,
  isSafeModelFabricProviderId
} from './model-fabric-schemas'
import { normalizeProviderBaseUrl } from './model-fabric-url-normalization'

const SNAPSHOT_CONTROL_CHAR_RE = /\p{Cc}/u

/** Zero-key Model Fabric provider placeholder (strictly rejects `keys`, `apiKey`, `secret`, `learnedAuthHeader`). */
export const SnapshotModelFabricProviderSchema = lazyZodSchema(() =>
  z
    .strictObject({
      id: z.string().refine(isSafeModelFabricProviderId, 'Invalid provider ID in snapshot.'),
      label: z
        .string()
        .refine(
          (v) => !SNAPSHOT_CONTROL_CHAR_RE.test(v),
          'Provider label cannot contain control chars.'
        )
        .transform((v) => v.trim())
        .refine((v) => v.length >= 1 && v.length <= 80, 'Invalid provider label length.'),
      presetId: z.enum(MODEL_FABRIC_PRESET_IDS),
      protocol: z.enum(MODEL_FABRIC_PROTOCOLS),
      baseUrl: z
        .string()
        .refine(
          (v) => !SNAPSHOT_CONTROL_CHAR_RE.test(v),
          'Provider baseUrl cannot contain control chars.'
        )
        .transform((v) => v.trim())
        .refine((v) => v.length >= 1 && v.length <= 2048, 'Invalid provider baseUrl length.'),
      authHeaderMode: z.enum(MODEL_FABRIC_AUTH_MODES),
      enabled: z.boolean(),
      requiresApiKey: z.boolean(),
      models: z.array(ModelFabricModelEntrySchema).max(MODEL_FABRIC_MAX_MODELS_PER_PROVIDER),
      failover: ModelFabricFailoverSchema,
      keyStrategy: z.enum(MODEL_FABRIC_KEY_STRATEGIES).optional(),
      cacheAffinity: z.enum(MODEL_FABRIC_CACHE_AFFINITY_MODES).optional(),
      allowPrivateNetwork: z.boolean().optional()
    })
    .refine(
      (entry) => !isReservedRouteGroupProviderId(entry.id),
      'Snapshot provider ID cannot use reserved identifier "pelago-group".'
    )
    .refine((entry) => {
      const res = normalizeProviderBaseUrl(entry.baseUrl, entry.protocol)
      return res.ok && res.normalized === entry.baseUrl
    }, 'Snapshot provider baseUrl must be a valid canonical normalized http(s) URL.')
    .refine(
      (entry) => entry.requiresApiKey === (entry.authHeaderMode !== 'none'),
      'Snapshot provider requiresApiKey must match authHeaderMode.'
    )
    .refine((entry) => {
      const seen = new Set<string>()
      for (const model of entry.models) {
        const folded = model.id.trim().toLowerCase()
        if (seen.has(folded)) {
          return false
        }
        seen.add(folded)
      }
      return true
    }, 'Snapshot provider model IDs must be unique (case-insensitive).')
)
export type PelagoSnapshotModelFabricProvider = z.infer<typeof SnapshotModelFabricProviderSchema>

/** Zero-key allowlisted cross-provider Model Fabric Route Group for `.pelago.json` snapshots. */
export const SnapshotModelFabricRouteGroupSchema = lazyZodSchema(() =>
  z
    .strictObject({
      id: z
        .string()
        .refine(isSafeModelFabricProviderId, 'Invalid route group ID in snapshot.')
        .refine(
          (id) => !isReservedRouteGroupProviderId(id),
          'Snapshot route group ID cannot use reserved identifier "pelago-group".'
        ),
      label: z
        .string()
        .refine(
          (v) => !SNAPSHOT_CONTROL_CHAR_RE.test(v),
          'Route group label cannot contain control chars.'
        )
        .transform((v) => v.trim())
        .refine((v) => v.length >= 1 && v.length <= 80, 'Invalid route group label length.'),
      strategy: z.enum(MODEL_FABRIC_ROUTE_STRATEGIES),
      cacheAffinity: z.enum(MODEL_FABRIC_CACHE_AFFINITY_MODES).optional(),
      targets: z
        .array(ModelFabricRouteGroupTargetSchema)
        .min(1)
        .max(MODEL_FABRIC_MAX_GROUP_TARGETS),
      enabled: z.boolean()
    })
    .refine((group) => {
      const seen = new Set<string>()
      for (const target of group.targets) {
        const key = `${target.providerId}\0${target.modelId.trim().toLowerCase()}`
        if (seen.has(key)) {
          return false
        }
        seen.add(key)
      }
      return true
    }, 'Snapshot route group targets must be unique.')
)
export type PelagoSnapshotModelFabricRouteGroup = z.infer<
  typeof SnapshotModelFabricRouteGroupSchema
>
