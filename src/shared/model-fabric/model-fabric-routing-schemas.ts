// Shared Zod schemas & defaults for Model Fabric v2 key strategies, cache affinity, and Route Groups.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { isSafeModelFabricModelId, isSafeModelFabricProviderId } from './model-fabric-identifiers'

export const MODEL_FABRIC_KEY_STRATEGIES = ['order', 'rotate', 'smart', 'pace'] as const
export type ModelFabricKeyStrategy = (typeof MODEL_FABRIC_KEY_STRATEGIES)[number]

export const MODEL_FABRIC_ROUTE_STRATEGIES = [
  'order',
  'rotate',
  'smart',
  'pace',
  'cheapest'
] as const
export type ModelFabricRouteStrategy = (typeof MODEL_FABRIC_ROUTE_STRATEGIES)[number]

export const MODEL_FABRIC_CACHE_AFFINITY_MODES = ['off', 'session', 'prefix'] as const
export type ModelFabricCacheAffinityMode = (typeof MODEL_FABRIC_CACHE_AFFINITY_MODES)[number]

/** Reserved virtual provider ID representing a cross-provider Pelago Route Group. */
export const PELAGO_ROUTE_GROUP_PROVIDER_ID = 'pelago-group'
export const MODEL_FABRIC_MAX_ROUTE_GROUPS = 32
export const MODEL_FABRIC_MAX_GROUP_TARGETS = 16

const CONTROL_CHAR_RE = /\p{Cc}/u

const SafeRoutingText = (min: number, max: number) =>
  z
    .string()
    .refine((value) => !CONTROL_CHAR_RE.test(value), 'Control characters are not allowed.')
    .transform((value) => value.trim())
    .refine((value) => value.length >= min && value.length <= max, `Length must be ${min}..${max}.`)

export function isReservedRouteGroupProviderId(providerId: string): boolean {
  return providerId.trim().toLowerCase() === PELAGO_ROUTE_GROUP_PROVIDER_ID
}

export function isRouteGroupSelection(
  selection: { providerId: string; modelId: string } | null | undefined
): boolean {
  return selection?.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID
}

/** Locked v0.1.1 default: `off` for `order`, `session` for all load-balancing/cost strategies. */
export function resolveDefaultCacheAffinity(
  strategy: ModelFabricKeyStrategy | ModelFabricRouteStrategy | undefined
): ModelFabricCacheAffinityMode {
  return !strategy || strategy === 'order' ? 'off' : 'session'
}

export function resolveEffectiveCacheAffinity(
  strategy: ModelFabricKeyStrategy | ModelFabricRouteStrategy | undefined,
  explicit: ModelFabricCacheAffinityMode | undefined
): ModelFabricCacheAffinityMode {
  return explicit ?? resolveDefaultCacheAffinity(strategy)
}

export const ModelFabricRouteGroupTargetSchema = lazyZodSchema(() =>
  z.strictObject({
    providerId: z
      .string()
      .refine(isSafeModelFabricProviderId, 'Invalid target provider ID.')
      .refine(
        (id) => !isReservedRouteGroupProviderId(id),
        'Route group targets cannot reference another route group.'
      ),
    modelId: SafeRoutingText(1, 256).refine(isSafeModelFabricModelId, 'Invalid model ID.'),
    enabled: z.boolean().optional()
  })
)
export type ModelFabricRouteGroupTarget = z.infer<typeof ModelFabricRouteGroupTargetSchema>

export const ModelFabricRouteGroupSchema = lazyZodSchema(() =>
  z
    .strictObject({
      id: z
        .string()
        .refine(isSafeModelFabricProviderId, 'Invalid route group ID.')
        .refine(
          (id) => !isReservedRouteGroupProviderId(id),
          'Route group ID cannot use reserved identifier "pelago-group".'
        ),
      label: SafeRoutingText(1, 80),
      strategy: z.enum(MODEL_FABRIC_ROUTE_STRATEGIES),
      cacheAffinity: z.enum(MODEL_FABRIC_CACHE_AFFINITY_MODES).optional(),
      targets: z
        .array(ModelFabricRouteGroupTargetSchema)
        .min(1)
        .max(MODEL_FABRIC_MAX_GROUP_TARGETS),
      enabled: z.boolean(),
      createdAt: z.number().finite().nonnegative(),
      updatedAt: z.number().finite().nonnegative()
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
    }, 'Route group targets must be unique (providerId + modelId).')
)
export type ModelFabricRouteGroup = z.infer<typeof ModelFabricRouteGroupSchema>

export type ModelFabricUpsertRouteGroupInput = {
  id: string
  label: string
  strategy: ModelFabricRouteStrategy
  cacheAffinity?: ModelFabricCacheAffinityMode | null
  targets: ModelFabricRouteGroupTarget[]
  enabled?: boolean
}
