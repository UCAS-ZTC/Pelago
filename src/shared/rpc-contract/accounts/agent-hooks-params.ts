import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const PrepareCodexForWslPaneParams = lazyZodSchema(() =>
  z
    .object({
      codexHome: z.string().max(4_096),
      orcaCodexHome: z.string().max(4_096),
      wslDistro: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .regex(/^[^\\/\r\n]+$/)
    })
    .strict()
)

export const ListPendingExternalCliAsksParams = lazyZodSchema(() => z.object({}).strict())

export const ResolvePendingExternalCliAskParams = lazyZodSchema(() =>
  z
    .object({
      askId: z.string().trim().min(1).max(128),
      decision: z.enum(['allow', 'deny']),
      expectedScreenAskId: z.string().trim().min(1).max(64).optional(),
      reason: z.string().max(400).optional()
    })
    .strict()
)
