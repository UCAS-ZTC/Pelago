import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export type PelagoApprovalNoticeState = 'waiting' | 'approved' | 'rejected'

export type PelagoApprovalNotice = {
  proposalId: string
  state: PelagoApprovalNoticeState
  /** Name of the manager who approved or rejected; omitted when the owner decided. */
  deciderName?: string
}

export const PelagoApprovalNoticeSchema = lazyZodSchema(() =>
  z.object({
    proposalId: z.string().min(1),
    state: z.enum(['waiting', 'approved', 'rejected']),
    deciderName: z.string().min(1).optional()
  })
)

export function readPelagoApprovalNotice(value: unknown): PelagoApprovalNotice | undefined {
  const parsed = PelagoApprovalNoticeSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
