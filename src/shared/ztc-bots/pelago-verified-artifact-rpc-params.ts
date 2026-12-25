// Lazy Zod RPC parameter schemas for Pelago Verified Artifacts & Source Grounding.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import {
  PELAGO_ARTIFACT_ID_PATTERN,
  PELAGO_ARTIFACT_PRODUCER_KINDS,
  PELAGO_GROUNDING_POLICIES,
  PELAGO_VERIFICATION_VERDICTS
} from './pelago-verified-artifact-contract'

const MAX_STRUCTURED_DATA_JSON_CHARS = 32_768

function isBoundedStructuredData(val: Record<string, unknown>): boolean {
  try {
    return JSON.stringify(val).length <= MAX_STRUCTURED_DATA_JSON_CHARS
  } catch {
    return false
  }
}

export const ZtcEvidenceRefSchema = lazyZodSchema(() =>
  z.strictObject({
    artifactId: z.string().regex(PELAGO_ARTIFACT_ID_PATTERN),
    spanIds: z.array(z.string().min(1).max(64)).max(50).optional(),
    label: z.string().trim().min(1).max(120).optional(),
    verdict: z.enum(PELAGO_VERIFICATION_VERDICTS).optional()
  })
)

export const PelagoClaimInputSchema = lazyZodSchema(() => {
  const attrVal = z.union([z.string().max(1_000), z.number().finite(), z.boolean(), z.null()])
  return z.strictObject({
    extractionClass: z.string().trim().min(1).max(64),
    extractionText: z.string().min(1).max(4_000),
    attributes: z
      .record(z.string().min(1).max(64), attrVal)
      .refine((rec) => Object.keys(rec).length <= 20, 'At most 20 span attributes allowed')
      .optional()
  })
})

export const PelagoArtifactExtractParams = lazyZodSchema(() =>
  z.strictObject({
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(500).optional(),
    filePath: z.string().min(1).max(1_024).optional(),
    text: z.string().min(1).max(524_288).optional(),
    sourceLabel: z.string().trim().min(1).max(200).optional(),
    worktreeId: z.string().trim().min(1).max(200).optional(),
    instructions: z.string().trim().min(1).max(4_000),
    classes: z.array(z.string().trim().min(1).max(64)).min(1).max(24).optional(),
    groundingPolicy: z.enum(PELAGO_GROUNDING_POLICIES).optional(),
    passes: z.union([z.literal(1), z.literal(2)]).optional(),
    modelSpec: z.string().trim().min(1).max(160).optional(),
    taskId: z.string().trim().min(1).max(120).optional(),
    contextId: z.string().trim().min(1).max(120).optional(),
    producerKind: z.enum(PELAGO_ARTIFACT_PRODUCER_KINDS).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoArtifactVerifyParams = lazyZodSchema(() =>
  z.strictObject({
    title: z.string().trim().min(1).max(160),
    description: z.string().trim().max(500).optional(),
    filePath: z.string().min(1).max(1_024).optional(),
    text: z.string().min(1).max(524_288).optional(),
    sourceLabel: z.string().trim().min(1).max(200).optional(),
    worktreeId: z.string().trim().min(1).max(200).optional(),
    claims: z.array(PelagoClaimInputSchema).min(1).max(500),
    summaryText: z.string().max(16_000).optional(),
    structuredData: z
      .record(z.string(), z.unknown())
      .refine(isBoundedStructuredData, 'structuredData exceeds 32 KiB limit')
      .optional(),
    groundingPolicy: z.enum(PELAGO_GROUNDING_POLICIES).optional(),
    taskId: z.string().trim().min(1).max(120).optional(),
    contextId: z.string().trim().min(1).max(120).optional(),
    producerKind: z.enum(PELAGO_ARTIFACT_PRODUCER_KINDS).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoArtifactGetParams = lazyZodSchema(() =>
  z.strictObject({
    artifactId: z.string().regex(PELAGO_ARTIFACT_ID_PATTERN),
    includeSnapshot: z.boolean().optional(),
    checkSourceFreshness: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoArtifactListParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().trim().min(1).max(120).optional(),
    taskId: z.string().trim().min(1).max(120).optional(),
    contextId: z.string().trim().min(1).max(120).optional(),
    worktreeId: z.string().trim().min(1).max(200).optional(),
    producerKind: z.enum(PELAGO_ARTIFACT_PRODUCER_KINDS).optional(),
    verdict: z.enum(PELAGO_VERIFICATION_VERDICTS).optional(),
    limit: z.number().int().min(1).max(200).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoArtifactRemoveParams = lazyZodSchema(() =>
  z.strictObject({
    artifactId: z.string().regex(PELAGO_ARTIFACT_ID_PATTERN),
    ...pelagoBotCallerFields()
  })
)

export const PelagoArtifactMemoryLinkParams = lazyZodSchema(() =>
  z.strictObject({
    scopeKey: z.string().trim().min(1).max(160),
    factText: z.string().trim().min(1).max(2_000),
    artifactId: z.string().regex(PELAGO_ARTIFACT_ID_PATTERN),
    spanIds: z.array(z.string().min(1).max(64)).max(50).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoArtifactPreviewOfficeParams = lazyZodSchema(() =>
  z.strictObject({
    filePath: z.string().min(1).max(1_024),
    worktreeId: z.string().trim().min(1).max(200).optional(),
    connectionId: z.string().trim().min(1).max(200).optional(),
    ...pelagoBotCallerFields()
  })
)
