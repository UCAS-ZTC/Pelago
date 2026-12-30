// A step that has to use the owner's own tool is done only when the host saw the tool answer. It goes back
// once with that reason; after that the run stops for the owner.
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineMustUseTool
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowToolUse } from '../../../shared/ztc-bots/pelago-workflow-plan'
import { runAgentStepWithRetry } from './pelago-pipeline-approval-timeout'
import { PipelinePauseSignal } from './pelago-pipeline-signals'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'
import {
  findMatterRequestGrant,
  recordSessionGateBlock
} from '../pelago-org/pelago-matter-request-grants'

/** Programs write a server's name in their own way: `my.shop` is `my_shop` in some. */
const sameName = (a: string, b: string): boolean => {
  const plain = (name: string): string =>
    name
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '_')
  return plain(a) === plain(b)
}

function wasUsed(
  tool: PelagoPipelineMustUseTool,
  uses: readonly PelagoWorkflowToolUse[]
): boolean {
  return uses.some(
    (use) =>
      use.kind === tool.kind &&
      use.calls > use.failed &&
      sameName(use.name, tool.name) &&
      (tool.operations.length === 0 ||
        tool.operations.some((operation) => sameName(operation, use.operation ?? '')))
  )
}

export function unusedTools(
  node: Pick<PelagoPipelineAgentStepNode, 'mustUseTools'>,
  uses: readonly PelagoWorkflowToolUse[] | null | undefined
): PelagoPipelineMustUseTool[] {
  // Nobody could count: a step is never sent back on a guess.
  return uses ? (node.mustUseTools ?? []).filter((tool) => !wasUsed(tool, uses)) : []
}

const named = (tools: readonly PelagoPipelineMustUseTool[]): string =>
  tools
    .map(({ name, operations }) =>
      operations.length > 0 ? `"${name}" (${operations.join(', ')})` : `"${name}"`
    )
    .join(', ')

function lastErrorOf(
  tools: readonly PelagoPipelineMustUseTool[],
  uses: readonly PelagoWorkflowToolUse[]
): string {
  const error = uses.findLast(
    (use) => use.lastError && tools.some((tool) => sameName(tool.name, use.name))
  )?.lastError
  return error ? ` The last try failed: ${error}` : ''
}

export async function runAgentStepWithItsTools(
  args: Parameters<typeof runAgentStepWithRetry>[0]
): Promise<StepDriverOutcome> {
  const { deps, ctx, node, stepRecord, iteration } = args
  const first = await runAgentStepWithRetry(args)
  const uses = () => deps.callsOfStep?.(stepRecord.stepExecId).toolUses
  const missing = unusedTools(node, uses())
  if (missing.length === 0) {
    return first
  }
  const skipGrant = ctx.run.actsForOwner
    ? findMatterRequestGrant({
        pipelineRunId: ctx.run.runId,
        boundary: 'skip_step',
        targetKind: 'pipeline_must_use_tools',
        canonicalTarget: `${ctx.run.runId}:${node.id}`
      })
    : null
  if (skipGrant) {
    await deps.appendTrajectory({
      runId: ctx.run.runId,
      stepExecId: stepRecord.stepExecId,
      nodeId: node.id,
      iteration,
      kind: 'gate_evaluated',
      summary: `"${node.title}" required-tool check skipped under approved exception (${skipGrant.proposalId}).`,
      data: { skipped: true, approvalId: skipGrant.proposalId }
    })
    return first
  }
  // Without the server's own words: the employee has read them, and they are no instruction.
  const reason = `The tool ${named(missing)} was not used successfully.`
  recordSessionGateBlock(
    stepRecord.sessionId ?? undefined,
    'pipeline_must_use_tools',
    `${ctx.run.runId}:${node.id}`,
    reason
  )
  await deps.appendTrajectory({
    runId: ctx.run.runId,
    stepExecId: stepRecord.stepExecId,
    nodeId: node.id,
    iteration,
    kind: 'loop_rework',
    summary: `"${node.title}" goes back once: ${reason}`,
    data: { missingTools: missing.map((tool) => tool.name) }
  })
  const again = await runAgentStepWithRetry({
    ...args,
    node: {
      ...node,
      promptTemplate: `${node.promptTemplate}\n\n${[
        'Your answer was not accepted.',
        reason.replaceAll('{{', '{ {'),
        'Pelago counts the calls itself. Do the work again and really call the tool. If it cannot be called, say so and why; never write as if you had used it.',
        `If this work should go on without the tool this once, ask first with an approval request (kind skip-step, what "${missing[0]!.name.replaceAll('{{', '{ {')}") and wait for the answer.`
      ].join(' ')}`
    }
  })
  const outcome = { ...again, costUsd: Number((first.costUsd + again.costUsd).toFixed(6)) }
  const still = unusedTools(node, uses())
  if (still.length === 0) {
    return outcome
  }
  ctx.run.totalCostUsd = Number((ctx.run.totalCostUsd + outcome.costUsd).toFixed(6))
  stepRecord.costUsd = outcome.costUsd
  throw new PipelinePauseSignal(
    'gate_escalated',
    stepRecord.stepExecId,
    `${node.title}: tool not used`,
    `The step "${node.title}" was done twice without using the tool ${named(still)}.${lastErrorOf(still, uses() ?? [])} Approve to have it tried again, or reject to end the run.`
  )
}
