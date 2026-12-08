// Zero-key allowlisted Model Fabric provider placeholder schema for `.pelago.json` company snapshots.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  MODEL_FABRIC_AUTH_MODES,
  MODEL_FABRIC_MAX_MODELS_PER_PROVIDER,
  MODEL_FABRIC_PRESET_IDS,
  MODEL_FABRIC_PROTOCOLS,
  ModelFabricFailoverSchema,
  ModelFabricModelEntrySchema,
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
      allowPrivateNetwork: z.boolean().optional()
    })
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
