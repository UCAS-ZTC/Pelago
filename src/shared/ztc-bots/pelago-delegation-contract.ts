// Shared contracts for Pelago Event-Driven Hierarchical Delegations & Anti-Silent-Stop Supervision.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import {
  PELAGO_DELEGATION_GRANT_SCOPES,
  PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES,
  type PelagoDelegationGrantScope
} from './pelago-org-schema'
import {
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_ROUTABLE_TIERS,
  type PelagoModelSpecialty,
  type PelagoRoutableTier
} from './pelago-model-registry-schema'
import type { BotAgent } from '../bots/bot-agent-ids'
import { OPEN_PARTS_CHOICES } from './pelago-matter-stop-contract'
import { PELAGO_ARTIFACT_ID_PATTERN } from './pelago-verified-artifact-contract'
import type { PelagoDelegationLiveProgress } from './pelago-delegation-question-contract'

export const PELAGO_DELEGATION_STATUSES = [
  'assigned',
  'in_progress',
  'submitted',
  'accepted',
  'rejected',
  'failed',
  'escalated',
  'stalled',
  'canceled'
] as const
export type PelagoDelegationStatus = (typeof PELAGO_DELEGATION_STATUSES)[number]

export const PELAGO_ACTIVE_DELEGATION_STATUSES: readonly PelagoDelegationStatus[] = [
  'assigned',
  'in_progress',
  'rejected'
]

export const PELAGO_TERMINAL_DELEGATION_STATUSES: readonly PelagoDelegationStatus[] = [
  'accepted',
  'canceled'
]

export const PELAGO_DELEGATION_NOTIFY_POLICIES = ['each', 'batch_all', 'fail_fast_cancel'] as const
export type PelagoDelegationNotifyPolicy = (typeof PELAGO_DELEGATION_NOTIFY_POLICIES)[number]

export const PELAGO_DELEGATION_MAX_SHARED_FILES = 5
export const PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES = 20 * 1024 * 1024

export type PelagoDelegationSharedFile = {
  /** Collision-safe filename stored inside `<assigneeHome>/received/<delegationId>/`. */
  name: string
  /** Absolute path to the copied file inside the assignee's workspace. */
  path: string
  /** Byte size of the copied regular file. */
  sizeBytes: number
  /** Original basename from the issuer when renamed on collision. */
  sourceName?: string
  /** Original source path on the issuer side (used to rewrite prompts on retry/restart). */
  sourcePath?: string
}

export type PelagoDelegationSkippedSharedFile = {
  path: string
  reason: string
}

/** The task ran on the employee's own program and model; nothing chose another one. */
export const MAIN_AGENT_ROUTING_SOURCE = 'main-agent'

export type PelagoDelegationRoutingMeta = {
  taskKind: 'delegation_code' | 'delegation_general'
  /** What the issuer suggested for the assignee's sub-agents. */
  requestedTier?: PelagoRoutableTier
  requestedSpecialty?: PelagoModelSpecialty
  /** Known only when a limit or an older version chose the model. */
  tier?: PelagoRoutableTier
  agent: BotAgent | string
  providerId?: string
  model?: string
  routingSource: string
  routingReason?: string
  escalatedFromTier?: PelagoRoutableTier
  escalationCount?: number
}

export type PelagoDelegationRevisionEntry = {
  revision: number
  status: PelagoDelegationStatus
  summary: string | null
  resultJson?: string | null
  autoCaptured?: boolean
  feedback: string | null
  sessionId?: string | null
  settledAt?: number | null
  rejectedAt?: number
  /** Set when the employee replaced this report before anybody accepted it; see `pelago-delegation-correction.ts`. */
  correctedAt?: number
  /** What the report that took its place changed, in the employee's words. */
  changeNote?: string
  /** With `correctedAt`: only other words, before anybody had read it. It bears no mark and uses up no correction. */
  isReworded?: true
  /** With `correctedAt`: handed in again because something changed on the matter since, which is no mistake of the maker. */
  answersChange?: true
  /** Handed in after the task was sent back, by a turn that did not know of it: a note, never the task's report. */
  isTooLate?: true
}

export type PelagoDelegationReviewWatchState = {
  /** Bot id currently responsible for reviewing, or `'owner'` once escalated to the human owner. */
  currentTarget: string
  /** Timestamp when the current target was reminded or escalated to. */
  lastNotifiedAt: number
  /** Current stage of submitted-review nudging. */
  stage: 'reminded' | 'escalated' | 'owner_notified'
  /** Every target already notified (`botId` or `'owner'`) so each level is notified at most once. */
  notifiedTargets: string[]
}

export type PelagoDelegationRecord = {
  delegationId: string
  batchId: string | null
  expectedCount?: number | null
  parentDelegationId: string | null
  issuerBotId: string | null
  issuerSessionId: string | null
  assigneeBotId: string
  assigneeSessionId: string | null
  title: string
  body: string
  acceptanceCriteria: string | null
  notifyPolicy: PelagoDelegationNotifyPolicy
  grantScopes: PelagoDelegationGrantScope[]
  status: PelagoDelegationStatus
  autoCaptured: boolean
  depth: number
  revisionCount: number
  maxRevisions: number
  timeoutMs: number
  stallNotifiedAt: number | null
  summary: string | null
  resultJson: string | null
  lastError: string | null
  feedback: string | null
  routing?: PelagoDelegationRoutingMeta | null
  revisionHistory?: PelagoDelegationRevisionEntry[]
  lastActivityAt: number
  createdAt: number
  updatedAt: number
  settledAt: number | null
  batchNotifiedAt?: number | null
  revisionStartedAt?: number | null
  reviewWatch?: PelagoDelegationReviewWatchState | null
  sharedFiles?: PelagoDelegationSharedFile[]
  sharedFilesCleanedAt?: number | null
  skippedSharedFiles?: PelagoDelegationSkippedSharedFile[]
  interimNotifiedRevision?: number | null
  progressNote?: string | null
  progressUpdatedAt?: number | null
  waitingPausedMs?: number
  waitingStartedAt?: number | null
  liveProgress?: PelagoDelegationLiveProgress | null
  /** Failed, passed up or without progress, and dealt with since; found when it is read, never stored. */
  dealtWithAt?: number
  /** Only on the answer to a report that was handed in again: what became of it, for the employee. */
  reportReceipt?: { outcome: 'corrected' | 'reworded' | 'unchanged' | 'answered'; message: string }
}

export const PelagoDelegationDispatchParams = lazyZodSchema(() =>
  z
    .strictObject({
      toBot: z.string().min(1),
      title: z.string().trim().min(1).max(160),
      body: z.string().trim().min(1).max(32_000),
      acceptanceCriteria: z.string().trim().max(2_000).optional(),
      batchId: z.string().trim().min(1).max(64).optional(),
      expectedCount: z.number().int().min(1).max(200).optional(),
      parentDelegationId: z.string().trim().min(1).max(64).optional(),
      after: z.array(z.string().trim().min(1).max(160)).max(5).optional(),
      notifyPolicy: z.enum(PELAGO_DELEGATION_NOTIFY_POLICIES).optional(),
      grantScopes: z.array(z.enum(PELAGO_DELEGATION_GRANT_SCOPES)).max(5).optional(),
      timeoutMinutes: z
        .number()
        .int()
        .min(PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES)
        .max(PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES)
        .optional(),
      maxRevisions: z.number().int().min(1).max(10).optional(),
      tier: z.enum(PELAGO_ROUTABLE_TIERS).optional(),
      specialty: z.enum(PELAGO_MODEL_SPECIALTIES).optional(),
      taskKind: z.enum(['delegation_code', 'delegation_general']).optional(),
      sharedFiles: z
        .array(
          z
            .string()
            .trim()
            .min(1)
            .max(512)
            .refine((p) => !/[\0\r\n]/.test(p), 'Shared file path cannot contain control characters.')
        )
        .max(PELAGO_DELEGATION_MAX_SHARED_FILES)
        .optional(),
      ...pelagoBotCallerFields()
    })
    .refine(
      (p) => !p.notifyPolicy || p.notifyPolicy === 'each' || Boolean(p.batchId),
      'batchId is required when notifyPolicy is batch_all or fail_fast_cancel.'
    )
)

export const PelagoDelegationReportParams = lazyZodSchema(() =>
  z.strictObject({
    delegationId: z.string().min(1).optional(),
    summary: z.string().trim().min(1).max(16_000),
    result: z.record(z.string(), z.unknown()).optional(),
    artifactIds: z.array(z.string().regex(PELAGO_ARTIFACT_ID_PATTERN)).max(20).optional(),
    deliverablePaths: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(512)
          .refine((p) => !/[\0\r\n]/.test(p), 'Deliverable path cannot contain control characters.')
      )
      .max(20)
      .optional(),
    checks: z.array(z.string().max(4_000)).max(50).optional(),
    correctionNote: z.string().trim().max(1_000).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoDelegationEscalateParams = lazyZodSchema(() => {
  const caller = pelagoBotCallerFields()
  return z.strictObject({
    delegationId: z.string().min(1).optional(),
    reason: z.string().trim().min(1).max(8_000),
    severity: z.enum(['warn', 'blocker']).optional(),
    callerSessionId: caller.callerSessionId,
    botToken: caller.botToken
  })
})

export type PelagoDelegationBatchSkipReason =
  | 'not_issued_by_caller'
  | 'in_progress'
  | 'already_accepted'
  | 'failed'
  | 'canceled'
  | 'escalated'
  | 'stalled'
  | 'report_corrected'
  | 'open_parts'
  | 'state_changed'

export type PelagoDelegationBatchSkippedItem = {
  delegationId: string
  status: PelagoDelegationStatus
  reasonCode: PelagoDelegationBatchSkipReason
  reason: string
}

export type PelagoDelegationBatchAcceptResult = {
  batchId: string
  acceptedCount: number
  skippedCount: number
  accepted: PelagoDelegationRecord[]
  skipped: PelagoDelegationBatchSkippedItem[]
}

export const PelagoDelegationActionParams = lazyZodSchema(() =>
  z
    .strictObject({
      delegationId: z.string().min(1).optional(),
      batchId: z.string().trim().min(1).max(64).optional(),
      action: z.enum(['accept', 'reject', 'cancel']),
      feedback: z.string().trim().max(8_000).optional(),
      note: z.string().trim().max(1_000).optional(),
      /** The version the caller looked at; needed to accept a report that was corrected. */
      reportVersion: z.number().int().min(1).max(10_000).optional(),
      /** Accepting a task with open parts: whether they stop or go on. */
      openParts: z.enum(OPEN_PARTS_CHOICES).optional(),
      ...pelagoBotCallerFields()
    })
    .refine(
      (p) => Boolean(p.delegationId) !== Boolean(p.batchId),
      'Provide either delegationId or batchId, not both.'
    )
    .refine((p) => !p.openParts || p.action === 'accept', 'openParts goes with "accept".')
    .refine(
      (p) => !p.batchId || p.action === 'accept',
      'Batch action is only supported for "accept".'
    )
)

export const PelagoDelegationStopPreviewParams = lazyZodSchema(() =>
  z.strictObject({ delegationId: z.string().min(1).max(80) })
)

export const PelagoDelegationListParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1).optional(),
    batchId: z.string().min(1).optional(),
    activeOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    ...pelagoBotCallerFields()
  })
)

/** Canonical Home Dashboard Executive Briefing card ID for an owner-dispatched delegation. */
export function delegationBriefingCardId(delegationId: string): string {
  const slug = delegationId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `directive-${slug || 'task'}`.slice(0, 80)
}
