import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { SessionId } from './structured-agent-session-identifiers'

const PipelineRunId = lazyZodSchema(() => z.string().min(1).max(160))

export const AgentSessionUpdateRecoverySnapshotParams = lazyZodSchema(() => z.object({}).strict())

export const AgentSessionUpdateRecoveryActionParams = lazyZodSchema(() =>
  z
    .object({
      sessionIds: z.array(SessionId).max(128).optional(),
      runIds: z.array(PipelineRunId).max(128).optional()
    })
    .strict()
)
