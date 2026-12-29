import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { sliceAtCodeUnitLimit } from '../../text/surrogate-safe-text-slice'

export const PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS = 240

export type PelagoApprovalNoticeState = 'waiting' | 'approved' | 'rejected'

export type PelagoApprovalNotice = {
  proposalId: string
  state: PelagoApprovalNoticeState
  /** Name of the manager who approved or rejected; omitted when the owner decided. */
  deciderName?: string
  /** Plain-language explanation of why the command is needed, written by the employee. */
  purpose?: string
}

export const PelagoApprovalNoticeSchema = lazyZodSchema(() =>
  z.object({
    proposalId: z.string().min(1),
    state: z.enum(['waiting', 'approved', 'rejected']),
    deciderName: z.string().min(1).optional(),
    purpose: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional()
  })
)

export function normalizePelagoApprovalNoticePurpose(
  raw: string | undefined
): string | undefined {
  if (typeof raw !== 'string') {
    return undefined
  }
  const singleLine = raw.replace(/\s+/g, ' ').trim()
  if (!singleLine) {
    return undefined
  }
  return sliceAtCodeUnitLimit(singleLine, PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).trim() || undefined
}

export function readPelagoApprovalNotice(value: unknown): PelagoApprovalNotice | undefined {
  const parsed = PelagoApprovalNoticeSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
