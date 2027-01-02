// One matter as the owner sees it on one page: what was asked, where it stands, who works on which part, what is waited
// for, the files and the cost. Read from the records that exist; the host sends facts, the window finds the words.
import * as z from 'zod'
import type { PelagoClaimsMark } from './pelago-claims-mark'
import type { PelagoDelegationRecord, PelagoDelegationStatus } from './pelago-delegation-contract'
import type {
  PelagoDelegationLiveProgress,
  PelagoDelegationQuestionRecord
} from './pelago-delegation-question-contract'
import type { PelagoAutomationNeedsOwnerRecord } from '../automations/history/automation-run-outcome'
import type { PelagoGovernanceProposalRecord } from './pelago-governance-contract'
import type { PelagoPipelinePausedReason } from './pelago-pipeline-contract'
import type { PelagoVerificationVerdict } from './pelago-verified-artifact-contract'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

/** Anything the owner can click on; the host finds the matter it belongs to. */
export const PELAGO_MATTER_REF_KINDS = [
  'task',
  'sheet',
  'question',
  'file',
  /** One run of a workflow. */
  'workflow',
  /** One run of a schedule. */
  'schedule',
  /** One order in a chat; `messageId` is the owner's message. */
  'chat'
] as const
export type PelagoMatterRefKind = (typeof PELAGO_MATTER_REF_KINDS)[number]

export const PelagoMatterRefSchema = lazyZodSchema(() =>
  z.strictObject({
    kind: z.enum(PELAGO_MATTER_REF_KINDS),
    id: z.string().trim().min(1).max(200),
    messageId: z.string().trim().min(1).max(400).optional()
  })
)
export type PelagoMatterRef = { kind: PelagoMatterRefKind; id: string; messageId?: string }

export const MAX_MATTER_INSTRUCTION_CHARS = 8_000

export const PelagoMatterDetailsParams = lazyZodSchema(() => z.strictObject({ ref: PelagoMatterRefSchema }))
export const PelagoMatterInstructParams = lazyZodSchema(() =>
  z.strictObject({
    ref: PelagoMatterRefSchema,
    text: z.string().trim().min(1).max(MAX_MATTER_INSTRUCTION_CHARS)
  })
)

/** The strongest of all its parts wins, in this order; the last three are ends. */
export type PelagoMatterState =
  | 'needs_owner'
  /** Cut off by the end of the app; it goes on when the owner has it resumed. */
  | 'to_resume'
  | 'stuck'
  | 'waiting'
  | 'running'
  | 'failed'
  | 'stopped'
  | 'done'

/** What could not be read; what depends on it is then unknown, not absent. */
export type PelagoMatterSource =
  | 'tasks'
  | 'sheets'
  | 'questions'
  | 'workflows'
  | 'schedules'
  | 'colleagues'
  | 'files'
  | 'costs'
  | 'chat'

/** Somebody other than the owner has to act. */
export type PelagoMatterWait = {
  kind: 'answer' | 'approval' | 'review' | 'handle' | 'colleague'
  who: string | null
  /** The part it stops. */
  title: string
  since: number
}

/** All that waits for the owner, as the dialogs that settle it take it. */
export type PelagoMatterOwnerWaits = {
  tasks: PelagoDelegationRecord[]
  sheets: PelagoGovernanceProposalRecord[]
  questions: PelagoDelegationQuestionRecord[]
  schedules: PelagoAutomationNeedsOwnerRecord[]
  /** Workflow runs that stand still without a sheet: paused, over their budget, interrupted. */
  workflows: { runId: string; title: string; reason: PelagoPipelinePausedReason | null; since: number }[]
}

export type PelagoMatterPart = {
  id: string
  /** A step of a workflow has no record of its own among the tasks. */
  kind: 'task' | 'step'
  title: string
  /** 0 for the topmost. */
  level: number
  who: string | null
  botId: string | null
  sessionId: string | null
  /** Null: the owner. */
  givenBy: string | null
  status: PelagoDelegationStatus
  progress: PelagoDelegationLiveProgress | null
  error: string | null
  claimsMark: PelagoClaimsMark | null
}

export type PelagoMatterFile = {
  name: string
  path: string | null
  artifactId: string | null
  verdict?: PelagoVerificationVerdict
  who: string | null
}

export type PelagoMatterEventKind =
  /** The owner added something; while it is open the employee has not got it yet. */
  | 'instructed'
  | 'handed_on'
  | 'handed_in'
  | 'corrected'
  | 'sent_back'
  | 'failed'
  | 'escalated'
  | 'stalled'
  | 'stopped'
  | 'question'
  | 'sheet'
  | 'step'
  | 'run'
  | 'file'

export type PelagoMatterEvent = {
  id: string
  at: number
  kind: PelagoMatterEventKind
  /** Null: the owner. */
  who: string | null
  to?: string | null
  /** The part it is about, unless that is the matter itself. */
  title?: string
  /** An answer, a reason, a correction in one line. */
  note?: string
  files?: string[]
  /** open: nobody has decided, answered or accepted yet. */
  outcome: 'open' | 'yes' | 'no' | null
  /** A sheet, for its words. */
  sheet?: Pick<PelagoGovernanceProposalRecord, 'action' | 'targetId' | 'summary' | 'payloadJson' | 'actorBotName'>
  /** Of several alike that follow each other the first is kept, with their number. */
  count?: number
  refused?: number
  /** All who were given a task in this line. */
  receivers?: string[]
}

export type PelagoMatterCost = {
  /** Null: nothing is known. */
  usd: number | null
  /** An engine on its own login names no price for its part. */
  isPartUnknown: boolean
}

export type PelagoMatterDetails = {
  ref: PelagoMatterRef
  kind: 'task' | 'chat' | 'workflow' | 'schedule'
  /** The schedule this is a run of. */
  scheduleId: string | null
  title: string
  /** The order in full, in the owner's words. */
  asked: string | null
  /** Null: the owner. */
  givenBy: string | null
  /** Who holds the whole of it. */
  holder: { botId: string; name: string; sessionId: string | null } | null
  startedAt: number
  endedAt: number | null
  state: PelagoMatterState
  /** Parts that go on although the state says that something waits. */
  othersRunning: number
  ownerWaits: PelagoMatterOwnerWaits
  waits: PelagoMatterWait[]
  parts: PelagoMatterPart[]
  /** Oldest first. */
  events: PelagoMatterEvent[]
  files: PelagoMatterFile[]
  cost: PelagoMatterCost
  /** What was reported for the whole. */
  result: { summary: string; isCorrected: boolean } | null
  /** The topmost task as it is stored; null for a chat order and a run. */
  task: PelagoDelegationRecord | null
  canInstruct: boolean
  /** The chats whose work waits to be resumed. Absent from an older host. */
  resumes?: string[]
  /** What a stop ends: the topmost open tasks, and the workflow runs. */
  stops: { tasks: string[]; workflows: { runId: string; title: string }[] }
  /** Earlier runs of the same schedule or workflow, newest first. */
  earlierRuns: { checked: number; fine: number } | null
  unread: PelagoMatterSource[]
}

/** now: it reads it in the turn it works on; waits: in the queue until the approval its turn waits for is decided; next:
 *  with its next step or when that turn ends; started: it rested and begins with it. */
export type PelagoMatterInstructOutcome =
  | 'now'
  | 'waits'
  | 'next'
  | 'started'
  /** Nothing was sent. */
  | 'handed_in'
  | 'ended'
  | 'paused'
  | 'unreachable'

export type PelagoMatterInstructResult = { outcome: PelagoMatterInstructOutcome; name: string }

/** The first line of an order, short enough for a heading. */
export function matterTitleOf(text: string, max = 80): string {
  const line =
    text
      .split(/\r?\n/)
      .map((part) => part.replace(/^[#>*\-\s]+/, '').trim())
      .find((part) => part !== '') ?? ''
  const letters = [...line]
  return letters.length > max ? `${letters.slice(0, max - 1).join('').trimEnd()}\u2026` : line
}
