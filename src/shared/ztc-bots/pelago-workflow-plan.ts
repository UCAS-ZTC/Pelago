// A workflow as an employee proposes it and its owner reads it: plain facts, confirmed before it runs by itself.
import type { PelagoPipelineDefinition } from './pelago-pipeline-contract'

/** What a step's employee needs. `none`: writing or judging text that is already there. */
export const PELAGO_WORKFLOW_TOOLS = [
  'web',
  'browser',
  'files',
  'documents',
  'programs',
  'none'
] as const
export type PelagoWorkflowTool = (typeof PELAGO_WORKFLOW_TOOLS)[number]

/** One thing a tool the owner added can do. */
export type PelagoWorkflowOwnToolOperation = {
  /** As the tool server names it. */
  name: string
  /** What it does, in the owner's language. */
  does: string
  /** It may change or send something outside Pelago, which nobody can take back. */
  changesThings: boolean
}

/** A tool the owner added themselves: a tool server (MCP), a skill or a program on this computer. */
export type PelagoWorkflowOwnTool = {
  kind: 'mcp' | 'skill' | 'program'
  /** As it is installed. */
  name: string
  /** What the step uses it for. */
  purpose: string
  /** For `mcp`: what the step may call. The owner's yes to the plan covers exactly these. */
  operations: PelagoWorkflowOwnToolOperation[]
  /** The step has not done its work unless it really used this tool. */
  mustUse: boolean
}

/** What a step really called, counted by the host and not told by the employee. */
export type PelagoWorkflowToolUse = {
  kind: 'mcp' | 'skill' | 'program' | 'built_in'
  /** The tool server, skill or program; the tool itself for a built-in one. */
  name: string
  operation: string | null
  calls: number
  failed: number
  firstAt: number
  lastAt: number
  lastError: string | null
  /** The start of the tool's own last answer, for a tool of the owner; words from outside. */
  lastAnswer?: string
}

export type PelagoWorkflowPlanStep = {
  title: string
  employeeBotId: string
  employeeName: string
  task: string
  /** How it is to be done, in the owner's words where they gave any. */
  how?: string
  tools: PelagoWorkflowTool[]
  ownTools: PelagoWorkflowOwnTool[]
  cautions: string[]
  review?: {
    employeeBotId: string
    employeeName: string
    criteria: string
    maxRounds: number
    ifStillFailing: 'ask_owner' | 'use_last'
    /** Tools of the owner the one who checks calls themself; absent when there are none. */
    ownTools?: PelagoWorkflowOwnTool[]
  }
  askOwnerAfter: boolean
}

export type PelagoWorkflowPlan = {
  goal: string
  steps: PelagoWorkflowPlanStep[]
  /** Hold for every step. */
  cautions: string[]
  /** What the owner did not say and the employee decided, so that they can correct it. */
  assumptions: string[]
  /** Filled in by the owner before each run. */
  questions: string[]
  /** Null: only when somebody starts it. */
  schedule: { cron: string; timezone: string | null } | null
  showOnHome: boolean
  /** After each run a short report goes into the chat the workflow was made in: result, files, tools used. */
  reportInChat: boolean
  maxTotalCostUsd: number | null
}

/** Waits for its owner. An active version of the same workflow goes on unchanged until then. */
export type PelagoWorkflowDraft = {
  pipelineId: string
  /** Goes up with every change; an answer names the one it was given for. */
  revision: number
  name: string
  plan: PelagoWorkflowPlan
  definition: PelagoPipelineDefinition
  /** The active version this replaces; null for a new workflow. */
  replacesVersion: number | null
  createdByBotId: string
  /** The chat it was asked for in, where changes are asked for too. */
  sessionId: string | null
  /** The newest trial run of this revision. */
  trialRunId: string | null
  createdAt: number
  updatedAt: number
}

export const PELAGO_WORKFLOW_CONFIRM_SOURCES = [
  'chat_card',
  'automations_page',
  'home_dialog',
  'cli',
  'employee_chat'
] as const
export type PelagoWorkflowConfirmSource = (typeof PELAGO_WORKFLOW_CONFIRM_SOURCES)[number]
export type PelagoWorkflowUiConfirmSource = 'chat_card' | 'automations_page' | 'home_dialog'

export const PELAGO_WORKFLOW_DRAFT_METHODS = {
  list: 'pelago.pipelines.drafts.list',
  get: 'pelago.pipelines.drafts.get',
  /** Runs this revision once; nothing is switched on and no schedule starts. */
  trial: 'pelago.pipelines.drafts.trial',
  confirm: 'pelago.pipelines.drafts.confirm',
  undoConfirm: 'pelago.pipelines.drafts.undoConfirm',
  discard: 'pelago.pipelines.drafts.discard'
} as const

export type PelagoWorkflowDraftListResult = { drafts: PelagoWorkflowDraft[] }
/** `draft: null`: it was confirmed or discarded meanwhile. */
export type PelagoWorkflowDraftGetResult = { draft: PelagoWorkflowDraft | null }
export type PelagoWorkflowDraftAnswerParams = { pipelineId: string; revision: number }
export type PelagoWorkflowDraftConfirmParams = PelagoWorkflowDraftAnswerParams & {
  confirmSource?: PelagoWorkflowUiConfirmSource
}
export type PelagoWorkflowDraftTrialResult = { runId: string }
export type PelagoWorkflowDraftConfirmResult = {
  pipeline: PelagoPipelineDefinition
  confirmedAt?: number
  undoDeadlineAt?: number
}
export type PelagoWorkflowDraftUndoConfirmResult = {
  restored: true
  draft: PelagoWorkflowDraft
}

/** On the chat row that shows a draft in the conversation it was made in. */
export type PelagoWorkflowDraftNotice = { pipelineId: string; revision: number; name: string }
