// Lazy Zod validation schemas for Pelago A2A RPC endpoints, persisted config, and inbound JSON-RPC payloads.
import * as z from 'zod'
import { isForbiddenHostLabel } from '../model-fabric/model-fabric-url-normalization'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PELAGO_PIPELINE_ID_PATTERN } from '../ztc-bots/pelago-pipeline-contract'
import { hasForbiddenJsonKey } from '../ztc-events/ztc-json-path-evaluator'
import {
  PELAGO_A2A_ID_PATTERN,
  PELAGO_A2A_MAX_PEERS,
  PELAGO_A2A_MAX_TOKENS
} from './pelago-a2a-contract'

const CONTROL_CHAR_RE = /\p{Cc}/u
const FORBIDDEN_KEYS_LOWER = new Set(['__proto__', 'constructor', 'prototype'])

function isSafeKey(id: string): boolean {
  const lower = id.toLowerCase()
  return (
    !FORBIDDEN_KEYS_LOWER.has(lower) && !(id in Object.prototype) && !(lower in Object.prototype)
  )
}

function isSafeHttpUrl(raw: string): boolean {
  if (CONTROL_CHAR_RE.test(raw)) {
    return false
  }
  try {
    const u = new URL(raw)
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password
  } catch {
    return false
  }
}

export function isSafePublicBaseUrl(raw: string): boolean {
  if (raw === '') {
    return true
  }
  if (!isSafeHttpUrl(raw)) {
    return false
  }
  try {
    const u = new URL(raw)
    return !u.search && !u.hash && !isForbiddenHostLabel(u.hostname)
  } catch {
    return false
  }
}

function isSafeRecord(maxChars: number) {
  return (val: Record<string, unknown>): boolean => {
    if (hasForbiddenJsonKey(val)) {
      return false
    }
    try {
      return JSON.stringify(val).length <= maxChars
    } catch {
      return false
    }
  }
}

export const PelagoA2aIdSchema = lazyZodSchema(() =>
  z.string().trim().regex(PELAGO_A2A_ID_PATTERN).refine(isSafeKey, 'Forbidden identifier')
)

export const PelagoA2aStatusParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoA2aServerConfigureParams = lazyZodSchema(() =>
  z.strictObject({
    enabled: z.boolean().optional(),
    bindHost: z.enum(['127.0.0.1', '0.0.0.0']).optional(),
    port: z.number().int().min(0).max(65_535).optional(),
    publicBaseUrl: z
      .string()
      .trim()
      .max(300)
      .refine(
        isSafePublicBaseUrl,
        'publicBaseUrl must be http(s) without credentials, query, fragment, or control chars'
      )
      .nullable()
      .optional(),
    publicCard: z.boolean().optional(),
    companyName: z.string().trim().min(1).max(120).optional(),
    companyDescription: z.string().trim().max(500).optional(),
    exposedPipelineIds: z
      .array(z.string().trim().regex(PELAGO_PIPELINE_ID_PATTERN))
      .max(64)
      .optional()
  })
)

export const PelagoA2aTokenCreateParams = lazyZodSchema(() =>
  z.strictObject({
    label: z.string().trim().min(1).max(80),
    allowedSkillIds: z.array(z.string().trim().min(1).max(80)).min(1).max(64),
    maxRequestsPerHour: z.number().int().min(1).max(1_000).optional(),
    maxCostUsdPerRun: z.number().min(0.001).max(100).optional()
  })
)

export const PelagoA2aTokenRevokeParams = lazyZodSchema(() =>
  z.strictObject({
    tokenId: PelagoA2aIdSchema
  })
)

function isSafePeerEndpointUrl(raw: string): boolean {
  if (!isSafeHttpUrl(raw)) {
    return false
  }
  try {
    const u = new URL(raw)
    return !u.search && !u.hash
  } catch {
    return false
  }
}

function sameHttpOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin
  } catch {
    return false
  }
}

export const PelagoA2aPeerUpsertParams = lazyZodSchema(() =>
  z
    .strictObject({
      peerId: PelagoA2aIdSchema.optional(),
      name: z.string().trim().min(1).max(100),
      cardUrl: z
        .string()
        .trim()
        .min(1)
        .max(500)
        .refine(
          isSafePeerEndpointUrl,
          'cardUrl must be a valid http(s) URL without credentials, query, or fragment'
        ),
      endpointUrl: z
        .string()
        .trim()
        .max(500)
        .refine(
          (v) => v === '' || isSafePeerEndpointUrl(v),
          'endpointUrl must be a valid http(s) URL without query or fragment'
        )
        .optional(),
      allowPrivateNetwork: z.boolean().optional(),
      authKind: z.enum(['none', 'bearer']).optional(),
      bearerToken: z.string().max(1_024).nullable().optional(),
      enabled: z.boolean().optional()
    })
    .refine((data) => !data.endpointUrl || sameHttpOrigin(data.cardUrl, data.endpointUrl), {
      path: ['endpointUrl'],
      message: 'endpointUrl must share the same origin as cardUrl'
    })
)

export const PelagoA2aPeerIdParams = lazyZodSchema(() =>
  z.strictObject({
    peerId: PelagoA2aIdSchema
  })
)

export const PelagoA2aPeerSendParams = lazyZodSchema(() =>
  z.strictObject({
    peerId: PelagoA2aIdSchema,
    skillId: z.string().trim().min(1).max(120).optional(),
    text: z.string().trim().min(1).max(32_000),
    data: z
      .record(z.string(), z.unknown())
      .refine(isSafeRecord(32_768), 'data invalid or too large')
      .optional(),
    timeoutMs: z
      .number()
      .int()
      .min(2_000)
      .max(10 * 60_000)
      .optional()
  })
)

export const PelagoA2aMessagePartSchema = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('text'),
      text: z.string().max(64_000),
      metadata: z.record(z.string(), z.unknown()).refine(isSafeRecord(8_192)).optional()
    }),
    z.strictObject({
      kind: z.literal('data'),
      data: z.record(z.string(), z.unknown()).refine(isSafeRecord(65_536)),
      metadata: z.record(z.string(), z.unknown()).refine(isSafeRecord(8_192)).optional()
    }),
    z.strictObject({
      kind: z.literal('file'),
      file: z.strictObject({
        uri: z.string().max(1_024).optional(),
        name: z.string().max(256).optional(),
        mimeType: z.string().max(128).optional()
      }),
      metadata: z.record(z.string(), z.unknown()).refine(isSafeRecord(8_192)).optional()
    })
  ])
)

export const PelagoA2aJsonRpcRequestSchema = lazyZodSchema(() =>
  z.strictObject({
    jsonrpc: z.literal('2.0'),
    id: z
      .union([z.string().max(128), z.number().int()])
      .nullable()
      .optional(),
    method: z.string().trim().min(1).max(64),
    params: z.record(z.string(), z.unknown()).refine(isSafeRecord(131_072)).optional()
  })
)

const PersistedAgentCardSchema = lazyZodSchema(() =>
  z.object({
    name: z.string().min(1).max(120),
    description: z.string().max(500),
    url: z.string().min(1).max(500).refine(isSafeHttpUrl),
    version: z.string().max(40),
    protocolVersion: z.string().max(24),
    capabilities: z.object({
      streaming: z.boolean(),
      pushNotifications: z.boolean(),
      stateTransitionHistory: z.boolean()
    }),
    defaultInputModes: z.array(z.string().max(64)).max(8),
    defaultOutputModes: z.array(z.string().max(64)).max(8),
    skills: z
      .array(
        z.object({
          id: z.string().min(1).max(80),
          name: z.string().min(1).max(120),
          description: z.string().max(500),
          tags: z.array(z.string().max(40)).max(12).optional()
        })
      )
      .max(64)
  })
)

const PersistedTokenMetaSchema = lazyZodSchema(() =>
  z.object({
    tokenId: PelagoA2aIdSchema,
    label: z.string().min(1).max(80),
    tokenTail: z.string().max(24),
    allowedSkillIds: z.array(z.string().min(1).max(80)).min(1).max(64),
    maxRequestsPerHour: z.number().int().min(1).max(1_000),
    maxCostUsdPerRun: z.number().finite().min(0.001).max(100),
    enabled: z.boolean(),
    createdAt: z.number().finite().nonnegative(),
    lastUsedAt: z.number().finite().nonnegative().nullable()
  })
)

const PersistedPeerSchema = lazyZodSchema(() =>
  z.object({
    peerId: PelagoA2aIdSchema,
    name: z.string().min(1).max(100),
    cardUrl: z.string().min(1).max(500).refine(isSafeHttpUrl),
    endpointUrl: z.string().min(1).max(500).refine(isSafeHttpUrl),
    allowPrivateNetwork: z.boolean(),
    authKind: z.enum(['none', 'bearer']),
    hasToken: z.boolean(),
    tokenTail: z.string().max(24).optional(),
    enabled: z.boolean(),
    cachedCard: PersistedAgentCardSchema.nullable(),
    lastProbedAt: z.number().finite().nonnegative().nullable(),
    lastProbeError: z.string().max(300).nullable(),
    createdAt: z.number().finite().nonnegative(),
    updatedAt: z.number().finite().nonnegative()
  })
)

export const PelagoA2aPersistedConfigSchema = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    server: z.object({
      enabled: z.boolean(),
      bindHost: z.enum(['127.0.0.1', '0.0.0.0']),
      port: z.number().int().min(0).max(65_535),
      publicBaseUrl: z.string().max(300).refine(isSafePublicBaseUrl).nullable(),
      publicCard: z.boolean(),
      companyName: z.string().min(1).max(120),
      companyDescription: z.string().max(500),
      exposedPipelineIds: z.array(z.string().regex(PELAGO_PIPELINE_ID_PATTERN)).max(64),
      tokens: z.array(PersistedTokenMetaSchema).max(PELAGO_A2A_MAX_TOKENS)
    }),
    peers: z.array(PersistedPeerSchema).max(PELAGO_A2A_MAX_PEERS)
  })
)

export const PELAGO_A2A_MAX_PEERS_LIMIT = PELAGO_A2A_MAX_PEERS
