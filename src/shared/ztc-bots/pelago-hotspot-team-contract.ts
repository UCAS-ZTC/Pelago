// Shared RPC parameter schema for 30-Day Git Hotspot One-Click Team Builder (`bots.org.hotspotTeamProposal`).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PelagoHotspotTeamProposalParams = lazyZodSchema(() =>
  z.strictObject({
    workspaceDir: z.string().trim().min(1).max(1024).optional(),
    windowDays: z.number().int().min(1).max(180).optional(),
    maxModules: z.number().int().min(1).max(12).optional()
  })
)
