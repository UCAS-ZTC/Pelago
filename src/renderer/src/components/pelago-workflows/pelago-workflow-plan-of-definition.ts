// A saved workflow as the plan its owner reads. Simple shapes come out whole; for the others the main steps are
// listed and `complete` says that there is more to it.
import type { Translate } from '@/i18n/use-translate'
import { pipelineInputLabel } from '@/components/pelago-pipelines/pelago-pipeline-input-label'
import type { Bot } from '../../../../shared/bot-types'
import { resolveDynamicOrgBotTarget } from '../../../../shared/ztc-bots/pelago-org-tree'
import { extractPipelineInputVariables } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineDefinition,
  PelagoPipelineGateStepNode,
  PelagoPipelineLoopNode,
  PelagoPipelineNode,
  PelagoPipelineRemoteAgentStepNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { resolvePipelineStepDisplayTitle } from '../../../../shared/ztc-bots/pelago-pipeline-step-title'
import type {
  PelagoWorkflowPlan,
  PelagoWorkflowPlanStep
} from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { mustUseToolsOf } from './pelago-workflow-own-tools'
import { criteriaOfPrompt, factsOfPrompt } from './pelago-workflow-plan-prompts'

export type SavedWorkflowPlan = { plan: PelagoWorkflowPlan; complete: boolean }

type Reading = {
  bots: readonly Bot[]
  t: Translate
  steps: PelagoWorkflowPlanStep[]
  complete: boolean
}

function employee(target: string, { bots, t }: Reading): { id: string; name: string } {
  const bot = resolveDynamicOrgBotTarget(bots, target)
  if (bot) {
    return { id: bot.id, name: bot.name }
  }
  const lower = target.trim().toLowerCase()
  const name =
    lower === '$chief'
      ? t('pelago.pipelines.targetChief', 'Chief of Staff')
      : lower === '$manager'
        ? t('pelago.pipelines.targetManager', 'Direct manager')
        : lower === '$dept_head' || lower.startsWith('dept:')
          ? t('pelago.workflows.plan.departmentHead', 'The head of the department')
          : t('pelago.automatic.employeeGone', 'An employee who is no longer here')
  return { id: target, name }
}

function agentStep(node: PelagoPipelineAgentStepNode, reading: Reading): PelagoWorkflowPlanStep {
  const who = employee(node.botTarget, reading)
  const writesOnly = node.executionMode === 'direct_http' || node.outputMode === 'verified_artifact'
  const savesFile = node.sinks?.some((sink) => sink.kind === 'write_file') ?? false
  const { task, how, cautions, tools, ownTools } = factsOfPrompt(node.promptTemplate, reading.t)
  const needed = mustUseToolsOf(node)
  return {
    title: resolvePipelineStepDisplayTitle({ title: node.title, prompt: node.promptTemplate }),
    employeeBotId: who.id,
    employeeName: who.name,
    task,
    ...(how ? { how } : {}),
    // A step may use tools without saying which ones; it lists none then.
    tools: tools.length > 0 ? tools : savesFile ? ['files'] : writesOnly ? ['none'] : [],
    // What each may do was read before the yes; a saved step only tells which tools there are.
    ownTools: ownTools.map(({ name, purpose }) => {
      const must = needed.find((tool) => tool.name === name)
      return {
        kind: must?.kind ?? 'mcp',
        name,
        purpose,
        operations: [],
        mustUse: must !== undefined
      }
    }),
    cautions,
    askOwnerAfter: false
  }
}

function remoteStep(
  node: PelagoPipelineRemoteAgentStepNode,
  { t }: Reading
): PelagoWorkflowPlanStep {
  return {
    title: node.title,
    employeeBotId: '',
    employeeName: t('pelago.workflows.plan.partnerTeam', 'A partner team'),
    task: factsOfPrompt(node.promptTemplate, t).task,
    tools: [],
    ownTools: [],
    cautions: [],
    askOwnerAfter: false
  }
}

/** The step only puts the finished result on Home; the plan says that in its own line. */
function onlyPublishes(node: PelagoPipelineNode): boolean {
  return node.kind === 'agent_step' && node.id === 'publish-home'
}

function pelagoCheck(
  gate: PelagoPipelineGateStepNode,
  loop: PelagoPipelineLoopNode | null
): NonNullable<PelagoWorkflowPlanStep['review']> {
  return {
    employeeBotId: '',
    employeeName: 'Pelago',
    criteria: gate.title,
    maxRounds: loop?.maxIterations ?? 1,
    ifStillFailing: loop?.onExhausted === 'accept_last' ? 'use_last' : 'ask_owner'
  }
}

/** A worker, somebody who checks, and the way back: one step with a review. */
function readLoop(node: PelagoPipelineLoopNode, reading: Reading): void {
  const [worker, second, third] = node.body
  if (worker?.kind !== 'agent_step') {
    reading.complete = false
    readNodes(node.body, reading)
    return
  }
  const step = agentStep(worker, reading)
  if (node.body.length === 2 && second?.kind === 'gate_step') {
    reading.steps.push({ ...step, review: pelagoCheck(second, node) })
    return
  }
  if (node.body.length === 3 && second?.kind === 'agent_step' && third?.kind === 'gate_step') {
    const reviewer = employee(second.botTarget, reading)
    reading.steps.push({
      ...step,
      review: {
        employeeBotId: reviewer.id,
        employeeName: reviewer.name,
        criteria: criteriaOfPrompt(second.promptTemplate, reading.t),
        maxRounds: node.maxIterations,
        ifStillFailing: node.onExhausted === 'accept_last' ? 'use_last' : 'ask_owner'
      }
    })
    return
  }
  reading.complete = false
  readNodes(node.body, reading)
}

function readGate(node: PelagoPipelineGateStepNode, reading: Reading): void {
  const before = reading.steps.at(-1)
  if (!before) {
    reading.complete = false
    return
  }
  if (node.gate.kind === 'human_approval') {
    before.askOwnerAfter = true
  } else if (before.review) {
    reading.complete = false
  } else {
    before.review = pelagoCheck(node, null)
  }
}

/** Reads nodes that run only sometimes or beside others, and says so on each of their steps. */
function readWithNote(nodes: readonly PelagoPipelineNode[], how: string, reading: Reading): void {
  const from = reading.steps.length
  readNodes(nodes, reading)
  for (const step of reading.steps.slice(from)) {
    step.how = step.how ? `${how} ${step.how}` : how
  }
}

function readNodes(nodes: readonly PelagoPipelineNode[], reading: Reading): void {
  const { t } = reading
  for (const node of nodes) {
    if (onlyPublishes(node)) {
      continue
    }
    switch (node.kind) {
      case 'agent_step':
        reading.steps.push(agentStep(node, reading))
        break
      case 'loop':
        readLoop(node, reading)
        break
      case 'gate_step':
        readGate(node, reading)
        break
      case 'sequence':
        readNodes(node.steps, reading)
        break
      case 'parallel':
        readWithNote(
          node.branches,
          t(
            'pelago.workflows.plan.atSameTime',
            'Done at the same time as the other parts of “{{title}}”.',
            {
              title: node.title
            }
          ),
          reading
        )
        break
      case 'branch':
        reading.complete = false
        readWithNote(
          [...node.thenSteps, ...(node.elseSteps ?? [])],
          t('pelago.workflows.plan.onlySometimes', 'Only when it is needed: {{title}}.', {
            title: node.title
          }),
          reading
        )
        break
      case 'remote_agent_step':
        reading.complete = false
        reading.steps.push(remoteStep(node, reading))
        break
      case 'subpipeline':
        reading.complete = false
        reading.steps.push({
          title: node.title,
          employeeBotId: '',
          employeeName: t('pelago.workflows.plan.otherWorkflow', 'Another workflow'),
          task: '',
          tools: [],
          ownTools: [],
          cautions: [],
          askOwnerAfter: false
        })
        break
    }
  }
}

/** What every one of several steps has to mind is said once, for everybody. */
function cautionsOfAll(steps: readonly PelagoWorkflowPlanStep[]): string[] {
  const [first, ...others] = steps
  return first && others.length > 0
    ? first.cautions.filter((line) => others.every((step) => step.cautions.includes(line)))
    : []
}

function showsOnHome(nodes: readonly PelagoPipelineNode[]): boolean {
  return nodes.some((node) => {
    switch (node.kind) {
      case 'agent_step':
      case 'remote_agent_step':
        return node.sinks?.some((sink) => sink.kind === 'upsert_card') ?? false
      case 'sequence':
        return showsOnHome(node.steps)
      case 'parallel':
        return showsOnHome(node.branches)
      case 'loop':
        return showsOnHome(node.body)
      case 'branch':
        return showsOnHome([...node.thenSteps, ...(node.elseSteps ?? [])])
      default:
        return false
    }
  })
}

function isPlan(value: unknown): value is PelagoWorkflowPlan {
  return (
    typeof value === 'object' &&
    value !== null &&
    'steps' in value &&
    Array.isArray(value.steps) &&
    'assumptions' in value &&
    Array.isArray(value.assumptions)
  )
}

/** The plan the owner confirmed, when the host keeps it with the workflow. */
export function storedPlanOf(definition: PelagoPipelineDefinition): PelagoWorkflowPlan | null {
  const stored: unknown = 'plan' in definition ? definition.plan : null
  return isPlan(stored) ? stored : null
}

export function planOfDefinition(
  definition: PelagoPipelineDefinition,
  { bots, t }: { bots: readonly Bot[]; t: Translate }
): SavedWorkflowPlan {
  const reading: Reading = { bots, t, steps: [], complete: true }
  readNodes(definition.rootNode.steps, reading)
  const { schedule } = definition
  const cautions = cautionsOfAll(reading.steps)
  return {
    complete: reading.complete,
    plan: {
      goal: definition.description?.trim() ?? '',
      steps: reading.steps.map((step) => ({
        ...step,
        cautions: step.cautions.filter((line) => !cautions.includes(line))
      })),
      cautions,
      assumptions: [],
      questions: extractPipelineInputVariables(definition.rootNode, definition.defaultState).map(
        ({ key }) => pipelineInputLabel(t, key)
      ),
      schedule: schedule?.enabled
        ? { cron: schedule.cron, timezone: schedule.timezone ?? null }
        : null,
      showOnHome: showsOnHome(definition.rootNode.steps),
      reportInChat: 'reportInChat' in definition && definition.reportInChat === true,
      maxTotalCostUsd: definition.maxTotalCostUsd
    }
  }
}

/** The stored plan with the schedule in use now, which can be switched without a new plan; else one read from
 *  the definition. */
export function savedWorkflowPlan(
  definition: PelagoPipelineDefinition,
  context: { bots: readonly Bot[]; t: Translate }
): SavedWorkflowPlan {
  const read = planOfDefinition(definition, context)
  const stored = storedPlanOf(definition)
  return stored
    ? {
        complete: true,
        plan: {
          ...stored,
          schedule: read.plan.schedule,
          maxTotalCostUsd: definition.maxTotalCostUsd
        }
      }
    : read
}
