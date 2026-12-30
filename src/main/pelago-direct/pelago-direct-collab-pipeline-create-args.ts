// Reads a workflow plan in its simple form, from the native `pipeline_create` tool and from
// `pelago bot pipeline create` alike. Every refusal names the field, so that it can be put right at once.
import { workflowTimeWords } from '../../shared/ztc-bots/pelago-workflow-time-words'
import {
  PELAGO_WORKFLOW_TOOLS,
  type PelagoWorkflowTool
} from '../../shared/ztc-bots/pelago-workflow-plan'
import type { OwnToolRequest } from '../bots/pelago-pipelines/pelago-workflow-own-tools'

export type CreateCollabPipelineReviewArg = {
  employee: string
  criteria: string
  maxRounds?: number
  ifStillFailing?: 'ask_owner' | 'use_last'
  /** What the one who checks calls themself, such as the orders the numbers came from. */
  ownTools: OwnToolRequest[]
}

export type CreateCollabPipelineStepArg = {
  employee: string
  task: string
  title?: string
  how?: string
  tools?: PelagoWorkflowTool[]
  ownTools: OwnToolRequest[]
  cautions: string[]
  review?: CreateCollabPipelineReviewArg
  askOwnerAfter?: boolean
}

export type CreateCollabPipelineInput = {
  /** The plan or workflow this changes; without it, one of the same name. */
  pipelineId?: string
  name: string
  goal: string
  steps: CreateCollabPipelineStepArg[]
  cautions: string[]
  assumptions: string[]
  questions?: string[]
  showOnHome: boolean
  reportInChat: boolean
  /** Null: only when somebody starts it. */
  schedule: string | null
  timezone?: string
}

/** No clock starts it. */
const MANUAL = 'manual'
const MAX_POINTS = 8
const MAX_POINT_CHARS = 240

/** Reads one object of a request; a refusal says where the field stands and what was expected. */
export class PlanFields {
  constructor(
    private readonly fields: Record<string, unknown>,
    private readonly at = ''
  ) {}

  path = (key: string): string => (this.at ? `${this.at}.${key}` : key)
  raw = (key: string): unknown => this.fields[key]
  has = (key: string): boolean =>
    this.fields[key] !== undefined && this.fields[key] !== null && this.fields[key] !== ''

  private wrong(key: string, expected: string): never {
    throw new Error(`"${this.path(key)}" must be ${expected}.`)
  }

  text(key: string, max: number): string {
    return this.optText(key, max) ?? this.wrong(key, `a text of 1 to ${max} characters`)
  }

  optText(key: string, max: number): string | undefined {
    const value = this.fields[key]
    if (!this.has(key)) {
      return undefined
    }
    const trimmed = typeof value === 'string' ? value.trim() : this.wrong(key, 'a text')
    if (trimmed.length > max) {
      this.wrong(key, `at most ${max} characters, it has ${trimmed.length}`)
    }
    return trimmed || undefined
  }

  bool(key: string, fallback: boolean): boolean {
    const value = this.fields[key]
    if (!this.has(key)) {
      return fallback
    }
    const word = typeof value === 'string' ? value.trim().toLowerCase() : value
    return word === true || word === 'true'
      ? true
      : word === false || word === 'false'
        ? false
        : this.wrong(key, 'true or false')
  }

  count(key: string, min: number, max: number): number | undefined {
    const value = this.fields[key]
    if (!this.has(key)) {
      return undefined
    }
    const number = typeof value === 'string' ? Number(value.trim() || Number.NaN) : value
    return typeof number === 'number' && Number.isInteger(number) && number >= min && number <= max
      ? number
      : this.wrong(key, `a whole number between ${min} and ${max}`)
  }

  oneOf<T extends string>(key: string, allowed: readonly T[]): T | undefined {
    const value = this.fields[key]
    return this.has(key)
      ? (allowed.find((entry) => entry === value) ?? this.wrong(key, `one of ${allowed.join(', ')}`))
      : undefined
  }

  /** A list of short texts; one text alone counts as a list of one. */
  texts(key: string, maxCount: number, maxChars: number): string[] {
    const value = this.fields[key]
    if (!this.has(key)) {
      return []
    }
    const list = typeof value === 'string' ? [value] : value
    if (!Array.isArray(list) || list.length > maxCount) {
      this.wrong(key, `a list of at most ${maxCount} texts`)
    }
    return list.map((_entry, index) =>
      new PlanFields({ ...list }, this.path(key)).text(String(index), maxChars)
    )
  }

  record(key: string): PlanFields {
    return new PlanFields(asRecord(this.fields[key], this.path(key)), this.path(key))
  }

  records(key: string, min: number, max: number): PlanFields[] {
    const value = this.fields[key]
    if (!Array.isArray(value) || value.length < min || value.length > max) {
      this.wrong(key, `a list of ${min} to ${max} objects`)
    }
    return value.map((entry, index) => {
      const at = `${this.path(key)}[${index}]`
      return new PlanFields(asRecord(entry, at), at)
    })
  }
}

function asRecord(raw: unknown, at: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`"${at}" must be an object.`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a plain object by the check above.
  return raw as Record<string, unknown>
}

function readTools(step: PlanFields): PelagoWorkflowTool[] | undefined {
  if (!step.has('tools')) {
    return undefined
  }
  const names = step.texts('tools', PELAGO_WORKFLOW_TOOLS.length, 40)
  const tools = names.map((name) => {
    const tool = PELAGO_WORKFLOW_TOOLS.find((entry) => entry === name.toLowerCase())
    if (!tool) {
      throw new Error(
        `"${step.path('tools')}" has "${name}"; possible are ${PELAGO_WORKFLOW_TOOLS.join(', ')}.`
      )
    }
    return tool
  })
  if (tools.includes('none') && tools.length > 1) {
    throw new Error(`"${step.path('tools')}": "none" stands alone, for a step that needs no tool.`)
  }
  return tools.length > 0 ? [...new Set(tools)] : undefined
}

function readOwnTools(step: PlanFields): OwnToolRequest[] {
  if (!step.has('own_tools')) {
    return []
  }
  return step.records('own_tools', 0, 6).map((tool) => ({
    kind: tool.oneOf('kind', ['mcp', 'skill', 'program']),
    name: tool.text('name', 120),
    purpose: tool.text('purpose', 300),
    operations: tool.texts('operations', 24, 128),
    ...(tool.has('must_use') ? { mustUse: tool.bool('must_use', true) } : {})
  }))
}

function readReview(step: PlanFields): CreateCollabPipelineReviewArg | undefined {
  if (!step.has('review')) {
    return undefined
  }
  const review = step.record('review')
  return {
    employee: review.text('employee', 120),
    criteria: review.text('criteria', 3_000),
    maxRounds: review.count('max_rounds', 1, 5),
    ifStillFailing: review.oneOf('if_still_failing', ['ask_owner', 'use_last']),
    ownTools: readOwnTools(review)
  }
}

/** When it runs is never left open: a plan that says "every day" and has no clock would just not run. */
function readSchedule(plan: PlanFields, about: readonly string[]): string | null {
  const schedule = plan.optText('schedule', 128)
  if (!schedule) {
    throw new Error(
      `"schedule" is missing: give a cron of 5 fields, such as "0 9 * * 1-5" for weekdays at 9, or "${MANUAL}" when somebody starts it.`
    )
  }
  if (schedule.toLowerCase() !== MANUAL) {
    return schedule
  }
  const words = workflowTimeWords(about)
  if (words) {
    throw new Error(
      `The plan says "${words}", but "schedule" is "${MANUAL}", so it would never start by itself. Give the cron for that time, or, if somebody is to start it each time, take the time out of the name and the goal.`
    )
  }
  return null
}

export function parseCreatePipelineArgs(args: Record<string, unknown>): CreateCollabPipelineInput {
  const plan = new PlanFields(args)
  const name = plan.text('name', 120)
  // Plans written for an earlier version say it in `description`.
  const described = plan.optText('description', 500)
  const goal = plan.optText('goal', 500) ?? described ?? plan.text('goal', 500)
  const steps = plan.records('steps', 1, 8).map(
    (step): CreateCollabPipelineStepArg => ({
      employee: step.text('employee', 120),
      task: step.text('task', 4_000),
      title: step.optText('title', 120),
      how: step.optText('how', 2_000),
      tools: readTools(step),
      ownTools: readOwnTools(step),
      cautions: step.texts('cautions', MAX_POINTS, MAX_POINT_CHARS),
      review: readReview(step),
      askOwnerAfter: step.bool('ask_owner_after', false)
    })
  )
  if (plan.raw('assumptions') === undefined) {
    throw new Error(
      '"assumptions" is missing: list what you decided yourself and the owner did not say, such as where a file goes or who checks; [] when there is nothing.'
    )
  }
  const pipelineId = plan.optText('pipeline_id', 80)
  const timezone = plan.optText('timezone', 64)
  return {
    ...(pipelineId ? { pipelineId } : {}),
    name,
    goal,
    steps,
    cautions: plan.texts('cautions', MAX_POINTS, MAX_POINT_CHARS),
    assumptions: plan.texts('assumptions', MAX_POINTS, MAX_POINT_CHARS),
    questions: plan.has('questions') ? plan.texts('questions', 4, 60) : undefined,
    showOnHome: plan.bool('show_on_home', true),
    reportInChat: plan.bool('report_in_chat', true),
    schedule: readSchedule(plan, [name, goal, described ?? '']),
    ...(timezone ? { timezone } : {})
  }
}
