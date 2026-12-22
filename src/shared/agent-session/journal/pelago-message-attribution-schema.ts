import * as z from 'zod'

/** Open wire/storage schema fields for host-stamped assistant message attribution (bounds enforced on write only). */
export const PelagoMessageAttributionSchemaFields = {
  provider: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  pelagoRouting: z
    .object({
      effort: z.string().min(1).optional(),
      tier: z.string().min(1).optional(),
      source: z.string().min(1).optional(),
      taskKind: z.string().min(1).optional(),
      escalatedFromTier: z.string().min(1).optional(),
      reason: z.string().min(1).optional(),
      estimatedCostUsd: z.number().finite().nonnegative().optional()
    })
    .optional()
}
