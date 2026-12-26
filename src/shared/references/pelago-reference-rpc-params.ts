// Lazy Zod RPC parameter schemas for `pelago.references.*` and `pelago.threadBrief.*` (0 eager top-level allocation).
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { PELAGO_REFERENCE_KINDS } from './pelago-reference-kinds'

const kindEnum = () => z.enum(PELAGO_REFERENCE_KINDS)

export const PelagoReferencesSearchParams = lazyZodSchema(() =>
  z
    .object({
      query: z.string().max(400).default(''),
      kinds: z.array(kindEnum()).max(12).optional(),
      limit: z.number().int().min(1).max(60).optional(),
      sessionId: z.string().max(160).optional(),
      workspaceId: z.string().max(260).optional()
    })
    .strict()
)

export const PelagoReferencesResolveParams = lazyZodSchema(() =>
  z
    .object({
      uri: z.string().min(1).max(2048),
      full: z.boolean().optional(),
      sessionId: z.string().max(160).optional(),
      workspaceId: z.string().max(260).optional()
    })
    .strict()
)

export const PelagoScratchCreateParams = lazyZodSchema(() =>
  z
    .object({
      kind: z.enum(['text', 'file', 'web', 'image']).default('text'),
      label: z.string().max(120).optional(),
      text: z.string().max(50_000).optional(),
      url: z.string().max(2048).optional(),
      title: z.string().max(240).optional(),
      fileUri: z.string().max(2048).optional(),
      filename: z.string().max(240).optional(),
      mediaType: z.string().max(120).optional(),
      sessionId: z.string().max(160).optional(),
      workspaceId: z.string().max(260).optional()
    })
    .strict()
)

export const PelagoScratchListParams = lazyZodSchema(() =>
  z
    .object({
      includeExpired: z.boolean().optional(),
      limit: z.number().int().min(1).max(100).optional()
    })
    .strict()
)

export const PelagoScratchDeleteParams = lazyZodSchema(() =>
  z.object({ id: z.string().min(1).max(120) }).strict()
)

export const PelagoScratchCiteParams = lazyZodSchema(() =>
  z
    .object({
      uriOrId: z.string().min(1).max(2048),
      sessionId: z.string().min(1).max(160),
      messageId: z.string().max(160).optional()
    })
    .strict()
)

export const PelagoTemporalQueryParams = lazyZodSchema(() =>
  z
    .object({
      referenceUri: z.string().max(2048).optional(),
      sessionId: z.string().max(160).optional(),
      startDate: z.string().max(16).optional(),
      endDate: z.string().max(16).optional(),
      limit: z.number().int().min(1).max(200).optional()
    })
    .strict()
)

export const PelagoThreadBriefGetParams = lazyZodSchema(() =>
  z.object({ threadId: z.string().min(1).max(200) }).strict()
)

export const PelagoThreadBriefReviseParams = lazyZodSchema(() =>
  z
    .object({
      threadId: z.string().min(1).max(200),
      feedback: z.string().min(1).max(2000)
    })
    .strict()
)

export const PelagoThreadBriefProposalListParams = lazyZodSchema(() =>
  z
    .object({
      status: z.enum(['open', 'dismissed', 'accepted']).optional(),
      limit: z.number().int().min(1).max(100).optional()
    })
    .strict()
)

export const PelagoThreadBriefProposalReviseParams = lazyZodSchema(() =>
  z
    .object({
      proposalId: z.string().min(1).max(120),
      feedback: z.string().min(1).max(2000)
    })
    .strict()
)

export const PelagoThreadBriefProposalDismissParams = lazyZodSchema(() =>
  z.object({ proposalId: z.string().min(1).max(120) }).strict()
)
