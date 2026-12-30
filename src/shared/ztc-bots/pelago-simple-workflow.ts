// Pure builder turning simplified workflow parameters into a validated Pelago SOP Pipeline AST.
// Only emits agent_step, loop, gate_step (json_path / human_approval), and optional shared Home card sink.
import { validatePipelineAstStructure } from './pelago-pipeline-ast-checks'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineGateStepNode,
  PelagoPipelineLoopNode,
  PelagoPipelineMustUseTool,
  PelagoPipelineNode,
  PelagoPipelineSequenceNode,
  PelagoPipelineStepSink
} from './pelago-pipeline-contract'
import { resolvePipelineStepDisplayTitle } from './pelago-pipeline-step-title'
import {
  buildScheduleOrNull,
  buildWorkflowCardId,
  cautionsBlock,
  clipTitle,
  formatOwnerInputsBlock,
  isTextOnlyStep,
  normalizeQuestionKeys,
  ownToolsBlock,
  stepPlanBlocks
} from './pelago-simple-workflow-parts'
import { simpleWorkflowPlan } from './pelago-simple-workflow-plan'
import type { PelagoWorkflowOwnTool } from './pelago-workflow-plan'
import {
  SIMPLE_WORKFLOW_COPY,
  type BuiltSimpleWorkflow,
  type SimpleWorkflowBuildInput,
  type SimpleWorkflowLocale,
  type SimpleWorkflowReviewInput,
  type SimpleWorkflowStepSummary,
  type WorkflowCopy
} from './pelago-simple-workflow-copy'

export { resolveLocalWorkflowTimezone } from './pelago-simple-workflow-parts'
export type {
  BuiltSimpleWorkflow,
  SimpleWorkflowBuildInput,
  SimpleWorkflowLocale,
  SimpleWorkflowReviewInput,
  SimpleWorkflowStepInput,
  SimpleWorkflowStepSummary
} from './pelago-simple-workflow-copy'

const MAX_STEPS = 8
const MAX_REVIEW_ROUNDS = 5
const DEFAULT_REVIEW_ROUNDS = 3
const APPROVAL_TIMEOUT_MS = 24 * 60 * 60_000

function mustUseToolsOf(
  tools: readonly PelagoWorkflowOwnTool[] | undefined
): PelagoPipelineMustUseTool[] {
  return (tools ?? []).flatMap(({ kind, name, operations, mustUse }) =>
    mustUse ? [{ kind, name, operations: operations.map((entry) => entry.name) }] : []
  )
}

function buildReviewLoopNode(params: {
  workerNode: PelagoPipelineAgentStepNode
  workerId: string
  stepTitle: string
  stepNum: number
  review: SimpleWorkflowReviewInput
  ownerInputsBlock: string
  cautions: string[]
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
    ...params.cautions,
    ...ownToolsBlock(copy, review.ownTools),
    copy.reviewJsonRule
  ]
  const mustUse = mustUseToolsOf(review.ownTools)
  const reviewerNode: PelagoPipelineAgentStepNode = {
    id: reviewId,
    kind: 'agent_step',
    title: clipTitle(copy.reviewStepTitle(stepTitle)),
    botTarget: review.employeeBotId,
    outputMode: 'json',
    promptTemplate: reviewParts.join('\n\n'),
    checks: workerId,
    ...(mustUse.length > 0 ? { mustUseTools: mustUse } : {})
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
      ...stepPlanBlocks(copy, input, step),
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
      isTextOnlyStep(step) ? copy.resultOnly : copy.resultWithFiles
    ]

    const mustUse = mustUseToolsOf(step.ownTools)
    const attachSinkDirectly = isLastStep && showOnHome && !hasReview && !askOwnerAfter
    const workerNode: PelagoPipelineAgentStepNode = {
      id: workerId,
      kind: 'agent_step',
      title: stepTitle,
      botTarget: step.employeeBotId,
      ...(isTextOnlyStep(step) && step.plainCall !== false
        ? { executionMode: 'direct_http' as const }
        : {}),
      outputMode: 'text',
      promptTemplate: workerParts.join('\n\n'),
      ...(mustUse.length > 0 ? { mustUseTools: mustUse } : {}),
      ...(attachSinkDirectly ? { sinks: [makeHomeSink(workerId)] } : {})
    }

    if (step.review) {
      const builtLoop = buildReviewLoopNode({
        workerNode, workerId, stepTitle, stepNum, review: step.review, ownerInputsBlock, copy,
        cautions: cautionsBlock(copy, step, input.cautions)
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
      // It only repeats a text that is there already.
      ...(lastStep.plainCall === true ? { executionMode: 'direct_http' as const } : {}),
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
    stepSummaries,
    plan: simpleWorkflowPlan({ ...input, name }, stepSummaries, questionKeys, schedule)
  }
}
