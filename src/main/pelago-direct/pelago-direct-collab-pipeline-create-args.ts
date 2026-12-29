// Argument parser for the Pelago Direct native `pipeline_create` tool (4-dialect JSON safe).
import {
  optBoundedInt,
  optBoundedStr,
  optEnum,
  parseOptionalJsonObject,
  reqBoundedStr
} from './pelago-direct-collab-executor-dev'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'

export type CreateCollabPipelineReviewArg = {
  employee: string
  criteria: string
  maxRounds?: number
  ifStillFailing?: 'ask_owner' | 'use_last'
}

export type CreateCollabPipelineStepArg = {
  employee: string
  task: string
  title?: string
  review?: CreateCollabPipelineReviewArg
  askOwnerAfter?: boolean
}

export type CreateCollabPipelineInput = {
  name: string
  description?: string
  steps: CreateCollabPipelineStepArg[]
  questions?: string[]
  showOnHome: boolean
  schedule?: string
  runNow: boolean
}

function asPlainRecord(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Argument "${label}" must be an object.`)
  }
  return raw as Record<string, unknown>
}

function parseOptionalBool(raw: unknown, key: string, fallback: boolean): boolean {
  if (raw === undefined || raw === null) {
    return fallback
  }
  if (typeof raw === 'boolean') {
    return raw
  }
  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase()
    if (lower === 'true') {
      return true
    }
    if (lower === 'false') {
      return false
    }
  }
  throw new Error(`Argument "${key}" must be a boolean.`)
}

function parseOptionalBoundedInt(
  rec: Record<string, unknown>,
  key: string,
  min: number,
  max: number
): number | undefined {
  const raw = rec[key]
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    return optBoundedInt({ [key]: Number(raw.trim()) }, key, min, max)
  }
  return optBoundedInt(rec, key, min, max)
}

function parseQuestions(raw: unknown): string[] | undefined {
  if (raw === undefined || raw === null) {
    return undefined
  }
  if (!Array.isArray(raw)) {
    throw new Error('Argument "questions" must be an array of short field names.')
  }
  if (raw.length > 4) {
    throw new Error('Argument "questions" can contain at most 4 items.')
  }
  const out: string[] = []
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i]
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new Error(`Argument "questions[${i}]" must be a non-empty string.`)
    }
    const trimmed = entry.trim()
    if (trimmed.length > 60) {
      throw new Error(`Argument "questions[${i}]" exceeds maximum length of 60 characters.`)
    }
    out.push(trimmed)
  }
  return out
}

function parseReview(raw: unknown, stepNum: number): CreateCollabPipelineReviewArg | undefined {
  if (raw === undefined || raw === null) {
    return undefined
  }
  const rec = asPlainRecord(raw, `steps[${stepNum - 1}].review`)
  return {
    employee: reqBoundedStr(rec, 'employee', 120),
    criteria: reqBoundedStr(rec, 'criteria', 3_000),
    maxRounds: parseOptionalBoundedInt(rec, 'max_rounds', 1, 5),
    ifStillFailing: optEnum(rec, 'if_still_failing', ['ask_owner', 'use_last'] as const)
  }
}

export function parseCreatePipelineArgs(args: Record<string, unknown>): CreateCollabPipelineInput {
  const name = reqBoundedStr(args, 'name', 120)
  const description = optBoundedStr(args, 'description', 500)
  const rawSteps = args.steps
  if (!Array.isArray(rawSteps) || rawSteps.length < 1 || rawSteps.length > 8) {
    throw new Error('Argument "steps" must be an array of 1 to 8 step objects.')
  }
  const steps: CreateCollabPipelineStepArg[] = rawSteps.map((entry, idx) => {
    const stepNum = idx + 1
    const rec = asPlainRecord(entry, `steps[${idx}]`)
    return {
      employee: reqBoundedStr(rec, 'employee', 120),
      task: reqBoundedStr(rec, 'task', 4_000),
      title: optBoundedStr(rec, 'title', 120),
      review: parseReview(rec.review, stepNum),
      askOwnerAfter: parseOptionalBool(rec.ask_owner_after, `steps[${idx}].ask_owner_after`, false)
    }
  })
  return {
    name,
    ...(description ? { description } : {}),
    steps,
    questions: parseQuestions(args.questions),
    showOnHome: parseOptionalBool(args.show_on_home, 'show_on_home', true),
    schedule: optBoundedStr(args, 'schedule', 128),
    runNow: parseOptionalBool(args.run_now, 'run_now', false)
  }
}

export async function executeDirectPipelineCollabTool(
  name: 'pipeline_list' | 'pipeline_create' | 'pipeline_run' | 'pipeline_run_status',
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  switch (name) {
    case 'pipeline_list':
      return services.listPipelines(caller, { enabledOnly: args.enabled_only !== false })
    case 'pipeline_create':
      if (!services.createPipeline) {
        throw new Error('Workflow creation service is unavailable in this session.')
      }
      return services.createPipeline(caller, parseCreatePipelineArgs(args))
    case 'pipeline_run':
      return services.runPipeline(caller, {
        pipelineId: reqBoundedStr(args, 'pipeline_id', 120),
        input: parseOptionalJsonObject(args.input_json, 'input_json'),
        worktreeId: optBoundedStr(args, 'worktree_id', 160)
      })
    case 'pipeline_run_status':
      return services.getPipelineRunStatus(caller, {
        runId: optBoundedStr(args, 'run_id', 120),
        pipelineId: optBoundedStr(args, 'pipeline_id', 120),
        limit: optBoundedInt(args, 'limit', 1, 25),
        waitSeconds: parseOptionalBoundedInt(args, 'wait_seconds', 0, 120)
      })
  }
}
