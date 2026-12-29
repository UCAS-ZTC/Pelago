import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { requiredString } from './rpc-param-primitives'

/** The newest files in one employee's folder. */
export const BotRecentFilesParams = lazyZodSchema(() =>
  z.object({
    botId: requiredString('Missing bot id'),
    limit: z.number().int().min(1).max(50).optional()
  })
)
