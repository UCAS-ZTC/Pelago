import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** Open forward-compatible wire schema; string vocabularies and length limits are clamped on write / filtered on read. */
export const AgentJournalHarnessSwitchSchema = lazyZodSchema(() =>
  z.object({
    fromAgent: z.string().min(1),
    fromModel: z.string().min(1).optional(),
    toAgent: z.string().min(1),
    toModel: z.string().min(1).optional(),
    routingSource: z.string().min(1).optional(),
    routingReason: z.string().min(1).optional(),
    tier: z.string().min(1).optional(),
    handoffMode: z.string().min(1).optional(),
    handoffMessageCount: z.number().int().nonnegative().optional(),
    handoffChars: z.number().int().nonnegative().optional(),
    handoffPreview: z.string().min(1).optional(),
    handoffModifiedFiles: z.array(z.string().min(1)).optional()
  })
)
