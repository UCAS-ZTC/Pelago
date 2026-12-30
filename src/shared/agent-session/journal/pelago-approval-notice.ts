import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { sliceAtCodeUnitLimit } from '../../text/surrogate-safe-text-slice'
import {
  PELAGO_APPROVAL_BOUNDARIES,
  PELAGO_BOUNDARY_ACTION_KINDS,
  type PelagoApprovalBoundary,
  type PelagoApprovalBoundaryDetail
} from '../../ztc-bots/pelago-approval-boundary'

export const PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS = 240

export type PelagoApprovalNoticeState = 'waiting' | 'approved' | 'rejected'

export type PelagoApprovalNotice = {
  proposalId: string
  state: PelagoApprovalNoticeState
  /** Name of the manager who approved or rejected; omitted when the owner decided. */
  deciderName?: string
  /** Plain-language explanation of why the command is needed, written by the employee. */
  purpose?: string
  /** Host-inferred boundary crossed by the request (shared with approval sheet). */
  boundary?: PelagoApprovalBoundary
  /** Short human-readable boundary target (repo, folder, domain, package). */
  boundaryTarget?: string
  /** Structured crossing detail used to render the exact same plain-language copy as the approval sheet. */
  boundaryDetail?: PelagoApprovalBoundaryDetail
}

export const PelagoApprovalNoticeBoundaryDetailSchema = lazyZodSchema(() =>
  z.object({
    actionKind: z.enum(PELAGO_BOUNDARY_ACTION_KINDS),
    target: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional(),
    branch: z.string().min(1).max(120).optional(),
    fileCount: z.number().int().positive().optional(),
    detail: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional()
  })
)

export const PelagoApprovalNoticeSchema = lazyZodSchema(() =>
  z.object({
    proposalId: z.string().min(1),
    state: z.enum(['waiting', 'approved', 'rejected']),
    deciderName: z.string().min(1).optional(),
    purpose: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional(),
    boundary: z.enum(PELAGO_APPROVAL_BOUNDARIES).optional(),
    boundaryTarget: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional(),
    boundaryDetail: PelagoApprovalNoticeBoundaryDetailSchema.optional()
  })
)

/** Open wire/replay schema for durable append-only journals: allows unknown or overlong optional
 *  fields through replay/storage while `readPelagoApprovalNotice` drops only invalid optional fields. */
export const PelagoApprovalNoticeWireSchema = lazyZodSchema(() =>
  z.object({
    proposalId: z.string(),
    state: z.enum(['waiting', 'approved', 'rejected']),
    deciderName: z.unknown().optional(),
    purpose: z.unknown().optional(),
    boundary: z.unknown().optional(),
    boundaryTarget: z.unknown().optional(),
    boundaryDetail: z
      .object({
        actionKind: z.unknown().optional(),
        target: z.unknown().optional(),
        branch: z.unknown().optional(),
        fileCount: z.unknown().optional(),
        detail: z.unknown().optional()
      })
      .nullable()
      .optional()
  })
)

/** Lenient reader for durable append-only journals: drops unrecognized or overlong optional fields
 *  without making historical or forward-version rows unreadable. */
export const StoredPelagoApprovalNoticeSchema = lazyZodSchema(() =>
  z.object({
    proposalId: z.string().min(1),
    state: z.enum(['waiting', 'approved', 'rejected']),
    deciderName: z.string().min(1).optional().catch(undefined),
    purpose: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional().catch(undefined),
    boundary: z.enum(PELAGO_APPROVAL_BOUNDARIES).optional().catch(undefined),
    boundaryTarget: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional().catch(undefined),
    boundaryDetail: z
      .object({
        actionKind: z.enum(PELAGO_BOUNDARY_ACTION_KINDS),
        target: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional().catch(undefined),
        branch: z.string().min(1).max(120).optional().catch(undefined),
        fileCount: z.number().int().positive().optional().catch(undefined),
        detail: z.string().min(1).max(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS).optional().catch(undefined)
      })
      .optional()
      .catch(undefined)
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
  const parsed = StoredPelagoApprovalNoticeSchema.safeParse(value)
  return parsed.success ? parsed.data : undefined
}
