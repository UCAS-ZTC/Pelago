import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const SetBlindReviewParams = lazyZodSchema(() =>
  z
    .object({
      sessionKey: z.string().trim().min(1).max(256),
      enabled: z.boolean()
    })
    .strict()
)

export const GetBlindReviewParams = lazyZodSchema(() =>
  z
    .object({
      sessionKey: z.string().trim().min(1).max(256)
    })
    .strict()
)
