// Pure builder turning simplified workflow parameters into a validated Pelago SOP Pipeline AST.
// Only emits agent_step, loop, gate_step (json_path / human_approval), and optional shared Home card sink.
import { validatePipelineAstStructure } from './pelago-pipeline-ast-checks'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineGateStepNode,
  PelagoPipelineLoopNode,
  PelagoPipelineNode,
  PelagoPipelineSchedule,
  PelagoPipelineSequenceNode,
  PelagoPipelineStepSink
} from './pelago-pipeline-contract'
import { validateCronTimezone, validatePipelineCron } from './pelago-pipeline-cron'
import { isSafeNodeId } from './pelago-pipeline-leaf-schemas'
import { resolvePipelineStepDisplayTitle } from './pelago-pipeline-step-title'
import {
  SIMPLE_WORKFLOW_COPY,
  type BuiltSimpleWorkflow,
  type SimpleWorkflowBuildInput,
  type SimpleWorkflowLocale,
  type SimpleWorkflowReviewInput,
  type SimpleWorkflowStepSummary,
  type WorkflowCopy
} from './pelago-simple-workflow-copy'

export type {
  BuiltSimpleWorkflow,
  SimpleWorkflowBuildInput,
  SimpleWorkflowLocale,
  SimpleWorkflowReviewInput,
  SimpleWorkflowStepInput,
  SimpleWorkflowStepSummary
} from './pelago-simple-workflow-copy'

const MAX_STEPS = 8
const MAX_QUESTIONS = 4
const MAX_REVIEW_ROUNDS = 5
const DEFAULT_REVIEW_ROUNDS = 3
const APPROVAL_TIMEOUT_MS = 24 * 60 * 60_000

function clipTitle(raw: string, maxLen = 120): string {
  const trimmed = raw.trim()
  return trimmed.length <= maxLen ? trimmed : trimmed.slice(0, maxLen).trimEnd()
}

function normalizeQuestionKeys(rawQuestions: readonly string[] | undefined): string[] {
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

function formatOwnerInputsBlock(copy: WorkflowCopy, questionKeys: readonly string[]): string {
  if (questionKeys.length === 0) {
    return ''
  }
  return [copy.ownerInputsHeading, ...questionKeys.map((key) => `- ${key}: {{input.${key}}}`)].join('\n')
}

function buildWorkflowCardId(pipelineId: string): string {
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

function buildScheduleOrNull(rawCron: string | null | undefined, timezone: string | null | undefined): PelagoPipelineSchedule | null {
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

function buildReviewLoopNode(params: {
  workerNode: PelagoPipelineAgentStepNode
  workerId: string
  stepTitle: string
  stepNum: number
  review: SimpleWorkflowReviewInput
  ownerInputsBlock: string
  copy: WorkflowCopy
}): { loopNode: PelagoPipelineLoopNode; maxRounds: number; ifStillFailing: 'ask_owner' | 'use_last' } {
  const { workerNode, workerId, stepTitle, stepNum, review, ownerInputsBlock, copy } = params
  const criteria = review.criteria.trim()
  if (!criteria) {
    throw new Error(`Step ${stepNum} review criteria must be non-empty.`)
  }
  const maxRounds = review.maxRounds ?? DEFAULT_REVIEW_ROUNDS
  if (!Number.isInteger(maxRounds) || maxRounds < 1 || maxRounds > MAX_REVIEW_ROUNDS) {
    throw new Error(`Step ${stepNum} review max_rounds must be an integer between 1 and ${MAX_REVIEW_ROUNDS}.`)
  }
  const ifStillFailing = review.ifStillFailing ?? 'ask_owner'
  const reviewId = `${workerId}-review`
  const reviewParts = [
    copy.reviewPromptHeader,
    ...(ownerInputsBlock ? [ownerInputsBlock] : []),
    `${copy.reviewWorkLabel}\n{{steps.${workerId}.summary}}`,
    `${copy.reviewCriteriaLabel}\n${criteria}`,
    copy.reviewJsonRule
  ]
  const reviewerNode: PelagoPipelineAgentStepNode = {
    id: reviewId,
    kind: 'agent_step',
    title: clipTitle(copy.reviewStepTitle(stepTitle)),
    botTarget: review.employeeBotId,
    outputMode: 'json',
    promptTemplate: reviewParts.join('\n\n')
  }
  const gateNode: PelagoPipelineGateStepNode = {
    id: `${workerId}-gate`,
    kind: 'gate_step',
    title: copy.reviewGateTitle,
    gate: {
      kind: 'json_path',
      condition: { path: `steps.${reviewId}.passed`, op: '=', value: true },
      requiredKeys: [`steps.${reviewId}.passed`]
    },
    onFail: 'loop_continue',
    feedbackTemplate: copy.reviewFailFeedback(reviewId)
  }
  return {
    maxRounds,
    ifStillFailing,
    loopNode: {
      id: `${workerId}-loop`,
      kind: 'loop',
      title: clipTitle(copy.reviewLoopTitle(stepTitle)),
      maxIterations: maxRounds,
      onExhausted: ifStillFailing === 'use_last' ? 'accept_last' : 'escalate',
      injectFeedback: true,
      body: [workerNode, reviewerNode, gateNode]
    }
  }
}

export function buildSimpleWorkflowDefinition(input: SimpleWorkflowBuildInput): BuiltSimpleWorkflow {
  const name = input.name.trim()
  if (!name || name.length > 120) {
    throw new Error('Workflow name must be 1 to 120 characters.')
  }
  const description = input.description?.trim() ? input.description.trim().slice(0, 500) : null
  if (!Array.isArray(input.steps) || input.steps.length < 1 || input.steps.length > MAX_STEPS) {
    throw new Error(`Workflow must have between 1 and ${MAX_STEPS} steps.`)
  }
  const locale: SimpleWorkflowLocale = input.locale ?? 'en'
  const copy = SIMPLE_WORKFLOW_COPY[locale]
  const questionKeys = normalizeQuestionKeys(input.questions)
  const defaultState: Record<string, unknown> = Object.fromEntries(questionKeys.map((key) => [key, '']))
  const ownerInputsBlock = formatOwnerInputsBlock(copy, questionKeys)
  const showOnHome = input.showOnHome !== false
  const cardId = showOnHome ? buildWorkflowCardId(input.pipelineId) : null
  const schedule = buildScheduleOrNull(input.schedule, input.timezone)

  const rootSteps: PelagoPipelineNode[] = []
  const stepSummaries: SimpleWorkflowStepSummary[] = []
  let prevWorkerId: string | null = null
  let lastWorkerId = 'step-1'
  let lastWorkerBotId = input.steps[0]!.employeeBotId

  const makeHomeSink = (workerId: string): PelagoPipelineStepSink => ({
    kind: 'upsert_card',
    cardId: cardId!,
    shared: true,
    titleTemplate: name.replace(/\{\{/g, '{ {'),
    statusTemplate: 'ok',
    markdownTemplate: `{{steps.${workerId}.summary}}`,
    tags: ['workflow']
  })

  for (let i = 0; i < input.steps.length; i += 1) {
    const step = input.steps[i]!
    const stepNum = i + 1
    const task = step.task.trim()
    if (!task) {
      throw new Error(`Step ${stepNum} task must be non-empty.`)
    }
    const workerId = `step-${stepNum}`
    const stepTitle = clipTitle(
      step.title?.trim() ||
        resolvePipelineStepDisplayTitle({
          title: undefined,
          prompt: task,
          fallbackTitle: copy.defaultStepTitle(stepNum)
        })
    )
    const isLastStep = i === input.steps.length - 1
    const hasReview = Boolean(step.review)
    const askOwnerAfter = step.askOwnerAfter === true

    const workerParts = [
      task,
      ...(ownerInputsBlock ? [ownerInputsBlock] : []),
      ...(prevWorkerId ? [`${copy.prevResultHeading}\n{{steps.${prevWorkerId}.summary}}`] : []),
      ...(hasReview
        ? [
            [
              copy.reworkHeading,
              `${copy.prevDraftLabel}: {{steps.${workerId}.summary}}`,
              `${copy.reviewFeedbackLabel}: {{loop.feedback}}`
            ].join('\n')
          ]
        : []),
      copy.resultOnly
    ]

    const attachSinkDirectly = isLastStep && showOnHome && !hasReview && !askOwnerAfter
    const workerNode: PelagoPipelineAgentStepNode = {
      id: workerId,
      kind: 'agent_step',
      title: stepTitle,
      botTarget: step.employeeBotId,
      outputMode: 'text',
      promptTemplate: workerParts.join('\n\n'),
      ...(attachSinkDirectly ? { sinks: [makeHomeSink(workerId)] } : {})
    }

    if (step.review) {
      const builtLoop = buildReviewLoopNode({
        workerNode, workerId, stepTitle, stepNum, review: step.review, ownerInputsBlock, copy
      })
      rootSteps.push(builtLoop.loopNode)
      stepSummaries.push({
        index: stepNum,
        title: stepTitle,
        employeeName: step.employeeName,
        reviewerName: step.review.employeeName,
        maxRounds: builtLoop.maxRounds,
        ifStillFailing: builtLoop.ifStillFailing,
        askOwnerAfter
      })
    } else {
      rootSteps.push(workerNode)
      stepSummaries.push({ index: stepNum, title: stepTitle, employeeName: step.employeeName, askOwnerAfter })
    }

    if (askOwnerAfter) {
      rootSteps.push({
        id: `${workerId}-approval`,
        kind: 'gate_step',
        title: clipTitle(copy.approvalStepTitle(stepTitle)),
        gate: {
          kind: 'human_approval',
          title: clipTitle(copy.approvalGateTitle(stepTitle)),
          promptTemplate: copy.approvalGatePrompt(workerId),
          timeoutMs: APPROVAL_TIMEOUT_MS
        },
        onFail: 'pause'
      })
    }
    prevWorkerId = workerId
    lastWorkerId = workerId
    lastWorkerBotId = step.employeeBotId
  }

  const lastStep = input.steps.at(-1)!
  if (showOnHome && (Boolean(lastStep.review) || lastStep.askOwnerAfter === true)) {
    // Publish on Home only after the final review loop passes and any final owner approval completes.
    rootSteps.push({
      id: 'publish-home',
      kind: 'agent_step',
      title: copy.publishHomeTitle,
      botTarget: lastWorkerBotId,
      tier: 'economy',
      outputMode: 'text',
      promptTemplate: copy.publishHomePrompt(lastWorkerId),
      sinks: [makeHomeSink(lastWorkerId)]
    })
  }

  const rootNode: PelagoPipelineSequenceNode = { id: 'root', kind: 'sequence', steps: rootSteps }
  const astErr = validatePipelineAstStructure(rootNode, defaultState, input.pipelineId)
  if (astErr) {
    throw new Error(astErr)
  }

  return {
    pipelineId: input.pipelineId,
    name,
    description,
    rootNode,
    defaultState,
    schedule,
    ownerBotId: input.ownerBotId,
    cardId,
    questionKeys,
    stepSummaries
  }
}
