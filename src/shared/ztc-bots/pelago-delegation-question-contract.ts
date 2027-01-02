// Shared contracts and Zod RPC schemas for delegation Q&A and live progress visibility.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'

export const PELAGO_DELEGATION_QUESTION_DIRECTIONS = ['upward', 'downward'] as const
export type PelagoDelegationQuestionDirection =
  (typeof PELAGO_DELEGATION_QUESTION_DIRECTIONS)[number]

export const PELAGO_DELEGATION_QUESTION_SOURCE_KINDS = ['delegation', 'pipeline_step'] as const
export type PelagoDelegationQuestionSourceKind =
  (typeof PELAGO_DELEGATION_QUESTION_SOURCE_KINDS)[number]

export const PELAGO_DELEGATION_QUESTION_STATUSES = [
  'open',
  'answered',
  'canceled',
  'closed'
] as const
export type PelagoDelegationQuestionStatus =
  (typeof PELAGO_DELEGATION_QUESTION_STATUSES)[number]

export type PelagoDelegationQuestionHop = {
  /** Bot asked at this hop, or null once routed to the human owner. */
  botId: string | null
  sessionId: string | null
  delegationId: string | null
  askedAt: number
  escalatedReason?: string | null
  note?: string | null
}

export type PelagoDelegationQuestionRecord = {
  questionId: string
  direction: PelagoDelegationQuestionDirection
  sourceKind: PelagoDelegationQuestionSourceKind
  delegationId: string | null
  pipelineRunId: string | null
  pipelineStepId: string | null
  taskTitle: string
  /** Bot that asked the question, or null when the owner asked downward. */
  askerBotId: string | null
  askerSessionId: string | null
  questionText: string
  questionNorm: string
  options: string[]
  readExternalContent: boolean
  /** Bot currently expected to answer, or null when waiting for the human owner. */
  currentTargetBotId: string | null
  currentTargetSessionId: string | null
  currentDelegationId: string | null
  originOwnerSessionId: string | null
  hopChain: PelagoDelegationQuestionHop[]
  targetAssignedAt: number
  ownerNotifiedAt: number | null
  status: PelagoDelegationQuestionStatus
  answerText: string | null
  answeredByBotId: string | null
  answeredAt: number | null
  answerDeliveredAt?: number | null
  answerReadExternalContent: boolean
  closeReason: string | null
  createdAt: number
  updatedAt: number
}

export type PelagoDelegationProgressSource =
  | 'explicit'
  | 'waiting_answer'
  | 'waiting_approval'
  | 'waiting_subordinate'
  /** The end of the app cut the work off, and only the owner's word takes it up again. */
  | 'waiting_resume'
  | 'tool_activity'
  | 'status'

export type PelagoDelegationWaitingKind =
  | 'answer'
  | 'owner_answer'
  | 'approval'
  | 'subordinate'
  | 'resume'

export type PelagoDelegationLiveProgress = {
  /** Single-sentence description of real current work or wait reason (never a fabricated percentage). */
  note: string
  /** Timestamp of this progress or activity observation. */
  updatedAt: number
  source: PelagoDelegationProgressSource
  waitingOnKind?: PelagoDelegationWaitingKind | null
  waitingOnBotId?: string | null
  waitingOnName?: string | null
  /** The employee below whose approval or answer the owner owes, or whose work is to be resumed, when this task itself
   *  asks for nothing. */
  waitingBelowName?: string | null
  waitingSinceAt?: number | null
  /** The chats to resume, while it waits for that. */
  resumeSessionIds?: string[]
  openQuestionId?: string | null
  openQuestionText?: string | null
  /** Wall elapsed milliseconds since the task started. */
  elapsedMs?: number
}

export const PELAGO_DELEGATION_QUESTION_MAX_OPTIONS = 6
export const PELAGO_DELEGATION_PROGRESS_NOTE_MAX_CHARS = 280
/** With `tellsEveryone` the note is a change of the order, not a line about progress. */
export const PELAGO_ORDER_CHANGE_NOTE_MAX_CHARS = 8_000
/** What holds now on a matter. Only against a pasted book: a longer one is refused, never cut. */
export const PELAGO_AGREEMENT_MAX_CHARS = 20_000

export const PelagoDelegationAskParams = lazyZodSchema(() =>
  z.strictObject({
    delegationId: z.string().trim().min(1).max(64).optional(),
    questionId: z.string().trim().min(1).max(64).optional(),
    question: z.string().trim().min(1).max(4_000),
    options: z
      .array(z.string().trim().min(1).max(120))
      .max(PELAGO_DELEGATION_QUESTION_MAX_OPTIONS)
      .optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoDelegationAnswerParams = lazyZodSchema(() =>
  z.strictObject({
    questionId: z.string().trim().min(1).max(64),
    text: z.string().trim().min(1).max(8_000),
    ...pelagoBotCallerFields()
  })
)

export const PelagoDelegationProgressParams = lazyZodSchema(() =>
  z.strictObject({
    delegationId: z.string().trim().min(1).max(64).optional(),
    note: z.string().trim().min(1).max(PELAGO_ORDER_CHANGE_NOTE_MAX_CHARS),
    tellsEveryone: z.boolean().optional(),
    agreement: z.string().trim().min(1).max(PELAGO_AGREEMENT_MAX_CHARS).optional(),
    ...pelagoBotCallerFields()
  }).refine(
    ({ note, tellsEveryone, agreement }) =>
      tellsEveryone === true || agreement !== undefined || note.length <= PELAGO_DELEGATION_PROGRESS_NOTE_MAX_CHARS,
    `A progress note has at most ${PELAGO_DELEGATION_PROGRESS_NOTE_MAX_CHARS} characters.`
  )
)

export const PelagoDelegationQuestionsListParams = lazyZodSchema(() =>
  z.strictObject({
    delegationId: z.string().trim().min(1).max(64).optional(),
    openOnly: z.boolean().optional(),
    ownerOnly: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    ...pelagoBotCallerFields()
  })
)
