// Which way an employee's step runs (their own tools, or one plain model call) and how long it may take.
import {
  PELAGO_PIPELINE_DEFAULT_STEP_TIMEOUT_MS,
  PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS,
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineNode
} from './pelago-pipeline-contract'

/** Work with tools: search, open pages, write a file. One model call keeps the 3 minutes. */
export const PELAGO_PIPELINE_TOOL_STEP_TIMEOUT_MS = 20 * 60_000
const ONE_TOOL_STEP_RUN_MS = 30 * 60_000
const SEVERAL_TOOL_STEPS_RUN_MS = 60 * 60_000
const LONGEST_FITTING_RUN_MS = 6 * 60 * 60_000
const SUBPIPELINE_MS = 60 * 60_000

type StepMode = Pick<
  PelagoPipelineAgentStepNode,
  'executionMode' | 'specialty' | 'personaMode' | 'outputMode' | 'extractConfig'
>

/** Reads facts out of a given text by itself, whatever the mode says. */
export function isGroundedExtractionStep(node: StepMode): boolean {
  return node.outputMode === 'verified_artifact' && Boolean(node.extractConfig)
}

/** Whether the step runs as the employee with their normal tools. `auto` does whenever the run may;
 *  `direct_http` never does; a step that must not see the employee's own context cannot. */
export function pipelineStepTakesTools(node: StepMode, runMayUseTools: boolean): boolean {
  switch (node.executionMode) {
    case 'delegation':
    case 'headless':
      return true
    case 'direct_http':
      return false
    default:
      return (
        (runMayUseTools && node.personaMode !== 'stateless') ||
        node.specialty === 'coding' ||
        node.specialty === 'debugging'
      )
  }
}

export function pipelineStepTimeoutMs(
  node: Pick<PelagoPipelineAgentStepNode, 'timeoutMs'>,
  withTools: boolean
): number {
  return (
    node.timeoutMs ??
    (withTools ? PELAGO_PIPELINE_TOOL_STEP_TIMEOUT_MS : PELAGO_PIPELINE_DEFAULT_STEP_TIMEOUT_MS)
  )
}

/** The total a workflow gets when nobody set one: room for each of its steps, rework included. */
export function fittingPipelineDurationMs(rootNode: PelagoPipelineNode): number {
  let toolSteps = 0
  const needed = (node: PelagoPipelineNode): number => {
    const all = (children: readonly PelagoPipelineNode[]): number =>
      children.reduce((sum, child) => sum + needed(child), 0)
    switch (node.kind) {
      case 'agent_step': {
        const withTools = !isGroundedExtractionStep(node) && pipelineStepTakesTools(node, true)
        toolSteps += withTools ? 1 : 0
        return pipelineStepTimeoutMs(node, withTools)
      }
      case 'sequence':
        return all(node.steps)
      case 'parallel':
        return all(node.branches)
      case 'loop':
        return node.maxIterations * all(node.body)
      case 'branch':
        return Math.max(all(node.thenSteps), all(node.elseSteps ?? []))
      case 'subpipeline':
        return node.timeoutMs ?? SUBPIPELINE_MS
      case 'remote_agent_step':
        return node.timeoutMs ?? PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS
      case 'gate_step':
        // A person's answer is waited for with the run paused.
        return node.gate.kind === 'shell' ? (node.gate.timeoutMs ?? 60_000) : 0
    }
  }
  const total = needed(rootNode)
  const least =
    toolSteps > 1
      ? SEVERAL_TOOL_STEPS_RUN_MS
      : toolSteps === 1
        ? ONE_TOOL_STEP_RUN_MS
        : PELAGO_PIPELINE_DEFAULT_TIMEOUT_MS
  return Math.min(LONGEST_FITTING_RUN_MS, Math.max(least, total))
}

/** What a step says when its time is up: read by the owner, so in minutes and with the way on. */
export function pipelineStepTimedOutText(title: string, timeoutMs: number): string {
  const minutes = Math.max(1, Math.round(timeoutMs / 60_000))
  return `Step "${title}" timed out: it was not finished after ${minutes} minute${minutes === 1 ? '' : 's'}. The finished steps are kept, so the run can go on from this step.`
}
