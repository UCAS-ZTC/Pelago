// Small pieces of a simple workflow: its labels, its card, when it runs, and what a step's prompt says besides the task.
import type { PelagoPipelineSchedule } from './pelago-pipeline-contract'
import { validateCronTimezone, validatePipelineCron } from './pelago-pipeline-cron'
import { isSafeNodeId } from './pelago-pipeline-leaf-schemas'
import type {
  SimpleWorkflowBuildInput,
  SimpleWorkflowStepInput,
  WorkflowCopy
} from './pelago-simple-workflow-copy'
import type { PelagoWorkflowOwnTool } from './pelago-workflow-plan'

const MAX_QUESTIONS = 4

export function clipTitle(raw: string, maxLen = 120): string {
  const trimmed = raw.trim()
  return trimmed.length <= maxLen ? trimmed : trimmed.slice(0, maxLen).trimEnd()
}

export function normalizeQuestionKeys(rawQuestions: readonly string[] | undefined): string[] {
  if (!rawQuestions || rawQuestions.length === 0) {
    return []
  }
  if (rawQuestions.length > MAX_QUESTIONS) {
    throw new Error(`At most ${MAX_QUESTIONS} questions are allowed.`)
  }
  const seen = new Set<string>()
  const keys: string[] = []
  for (const raw of rawQuestions) {
    // Dots and braces break `{{input.<key>}}` dot-path rendering, so normalize them away.
    const cleaned = raw.replace(/[.{}\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim()
    if (!cleaned || !isSafeNodeId(cleaned)) {
      throw new Error(`Invalid question label: "${raw}".`)
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned)
      keys.push(cleaned)
    }
  }
  return keys
}

export function formatOwnerInputsBlock(copy: WorkflowCopy, questionKeys: readonly string[]): string {
  if (questionKeys.length === 0) {
    return ''
  }
  return [copy.ownerInputsHeading, ...questionKeys.map((key) => `- ${key}: {{input.${key}}}`)].join('\n')
}

export function buildWorkflowCardId(pipelineId: string): string {
  const slug = pipelineId.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 56)
  return `wf-${slug || 'result'}`
}

export function resolveLocalWorkflowTimezone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone?.trim()
    return tz ? validateCronTimezone(tz) : null
  } catch {
    return null
  }
}

export function buildScheduleOrNull(rawCron: string | null | undefined, timezone: string | null | undefined): PelagoPipelineSchedule | null {
  const trimmed = rawCron?.trim()
  if (!trimmed) {
    return null
  }
  const tz = timezone !== undefined ? validateCronTimezone(timezone) : resolveLocalWorkflowTimezone()
  const check = validatePipelineCron(trimmed, tz)
  if (!check.ok) {
    throw new Error(`Invalid schedule "${trimmed}": ${check.error}`)
  }
  return { enabled: true, cron: trimmed, ...(tz ? { timezone: tz } : {}), skipIfRunning: true }
}

const listed = (heading: string, lines: readonly string[]): string[] =>
  lines.length > 0 ? [[heading, ...lines.map((line) => `- ${line}`)].join('\n')] : []

/** What to mind: the step's own points, then the ones that hold for every step. */
export function cautionsBlock(
  copy: WorkflowCopy,
  step: SimpleWorkflowStepInput,
  forAll: readonly string[] | undefined
): string[] {
  return listed(copy.cautionsHeading, [...(step.cautions ?? []), ...(forAll ?? [])])
}

/** The owner's tools under their heading, with those that really have to be called. */
export function ownToolsBlock(
  copy: WorkflowCopy,
  tools: readonly PelagoWorkflowOwnTool[] | undefined,
  others: readonly string[] = []
): string[] {
  const own = tools ?? []
  const mustUse = own.filter((tool) => tool.mustUse).map((tool) => tool.name)
  return listed(copy.toolsHeading, [
    ...others,
    ...own.map(copy.ownToolLine),
    ...(mustUse.length > 0 ? [copy.mustUseLine(mustUse.join(', '))] : [])
  ])
}

export function isTextOnlyStep(step: SimpleWorkflowStepInput): boolean {
  return step.tools?.length === 1 && step.tools[0] === 'none' && !step.ownTools?.length
}

/** The plan's own words, each under a plain heading, in the order a person would say them. */
export function stepPlanBlocks(
  copy: WorkflowCopy,
  input: SimpleWorkflowBuildInput,
  step: SimpleWorkflowStepInput
): string[] {
  const tools = (step.tools ?? []).filter((tool) => tool !== 'none')
  return [
    ...(input.goal?.trim() ? [`${copy.goalHeading}\n${input.goal.trim()}`] : []),
    ...(step.how?.trim() ? [`${copy.howHeading}\n${step.how.trim()}`] : []),
    ...ownToolsBlock(
      copy,
      step.ownTools,
      tools.map((tool) => copy.toolNames[tool])
    ),
    ...cautionsBlock(copy, step, input.cautions)
  ]
}
