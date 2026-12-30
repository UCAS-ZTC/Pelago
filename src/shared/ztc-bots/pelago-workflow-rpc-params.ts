// Lazy Zod RPC parameter schemas for workflow plans that wait for their owner (`pelago.pipelines.drafts.*`).
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import { PELAGO_PIPELINE_ID_PATTERN } from './pelago-pipeline-contract'
import { isSafeBoundedRecord } from './pelago-pipeline-node-schema'

const MAX_PLAN_JSON_CHARS = 131_072
const MAX_INPUT_JSON_CHARS = 65_536

export const PelagoWorkflowDraftListParams = lazyZodSchema(() =>
  z.strictObject({ ...pelagoBotCallerFields() })
)

export const PelagoWorkflowDraftGetParams = lazyZodSchema(() =>
  z.strictObject({
    pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN),
    ...pelagoBotCallerFields()
  })
)

const answerFields = () => ({
  pipelineId: z.string().regex(PELAGO_PIPELINE_ID_PATTERN),
  /** The revision the answer is for; another one is refused. */
  revision: z.number().int().min(1),
  ...pelagoBotCallerFields()
})

export const PelagoWorkflowDraftAnswerParams = lazyZodSchema(() => z.strictObject(answerFields()))

export const PelagoWorkflowDraftConfirmParams = lazyZodSchema(() =>
  z.strictObject({
    ...answerFields(),
    confirmSource: z.enum(['chat_card', 'automations_page', 'home_dialog']).optional()
  })
)

export const PelagoWorkflowDraftTrialParams = lazyZodSchema(() =>
  z.strictObject({
    ...answerFields(),
    /** What the owner fills in before each run (`plan.questions`), for this one. */
    input: z
      .record(z.string(), z.unknown())
      .refine(isSafeBoundedRecord(MAX_INPUT_JSON_CHARS), 'input invalid or too large')
      .optional()
  })
)

/** `plan`: the simple form `pelago bot pipeline create --example` prints; its own reader names a wrong field. */
export const PelagoWorkflowDraftCreateParams = lazyZodSchema(() =>
  z.strictObject({
    plan: z
      .record(z.string(), z.unknown())
      .refine(isSafeBoundedRecord(MAX_PLAN_JSON_CHARS), 'plan invalid or too large'),
    ...pelagoBotCallerFields()
  })
)

export const PelagoWorkflowOwnToolsParams = lazyZodSchema(() =>
  z.strictObject({
    employee: z.string().trim().min(1).max(120),
    ...pelagoBotCallerFields()
  })
)
