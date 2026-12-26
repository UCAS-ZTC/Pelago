// Lazy Zod RPC parameter schemas for Pelago Presentations preview & renderer inspection.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from '../ztc-bots/pelago-governance-contract'

export const PelagoPresentationInspectParams = lazyZodSchema(() =>
  z.strictObject({
    filePath: z.string().trim().min(1).max(1_024),
    worktreeId: z.string().trim().min(1).max(200).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoPresentationRendererStatusParams = lazyZodSchema(() =>
  z.strictObject({
    ...pelagoBotCallerFields()
  })
)
