import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

import {
  PELAGO_HANDOFF_MODES,
  PELAGO_ROUTING_SOURCES,
  PELAGO_ROUTING_TIERS
} from '../lifecycle/provider-switch/pelago-provider-handle-pool'

export const AgentJournalHarnessSwitchSchema = lazyZodSchema(() =>
  z.object({
    fromAgent: z.string().min(1),
    fromModel: z.string().min(1).max(512).optional(),
    toAgent: z.string().min(1),
    toModel: z.string().min(1).max(512).optional(),
    routingSource: z.enum(PELAGO_ROUTING_SOURCES).optional(),
    routingReason: z.string().min(1).max(320).optional(),
    tier: z.enum(PELAGO_ROUTING_TIERS).optional(),
    handoffMode: z.enum(PELAGO_HANDOFF_MODES).optional(),
    handoffMessageCount: z.number().int().nonnegative().optional(),
    handoffChars: z.number().int().nonnegative().optional(),
    handoffPreview: z.string().min(1).max(3000).optional(),
    handoffModifiedFiles: z.array(z.string().min(1).max(240)).max(40).optional()
  })
)
