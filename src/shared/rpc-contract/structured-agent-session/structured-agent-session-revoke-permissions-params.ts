import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { SessionId } from './structured-agent-session-identifiers'

export const AgentSessionRevokePermissionsParams = lazyZodSchema(() =>
  z
    .object({
      sessionId: SessionId
    })
    .strict()
)
