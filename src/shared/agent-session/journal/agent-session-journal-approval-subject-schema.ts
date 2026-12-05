import * as z from 'zod'
import { AGENT_JOURNAL_PROMPT_INTENTS } from './agent-session-journal-types'

export const PromptOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string().optional(),
  preview: z.string().optional(),
  intent: z.enum(AGENT_JOURNAL_PROMPT_INTENTS).optional()
})

export const FreeTextInputSchema = z.object({
  allowEmpty: z.boolean().optional(),
  multiline: z.boolean().optional(),
  initialValue: z.string().optional(),
  placeholder: z.string().optional()
})

export const ApprovalMatchedAskRuleSchema = z.object({
  source: z.string(),
  toolName: z.string(),
  ruleContent: z.string().optional()
})
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { knownTags, openDiscriminatedUnion } from './agent-session-journal-open-union'

const KnownApprovalSubject = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('plan'), text: z.string().min(1), filePath: z.string().optional() }),
    z.object({
      kind: z.literal('url'),
      url: z.string().min(1),
      completedAt: z.number().finite().optional()
    })
  ])
)
export const AGENT_JOURNAL_APPROVAL_SUBJECT_KINDS = knownTags(KnownApprovalSubject)
/** Open like blocks; a subject this build cannot draw is never approvable here
 *  (agent-session-approval-subject.ts). */
export const AgentJournalApprovalSubjectSchema = openDiscriminatedUnion(KnownApprovalSubject)
