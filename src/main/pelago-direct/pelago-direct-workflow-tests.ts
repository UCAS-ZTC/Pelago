// A coding workflow runs the project's tests itself right after the employee's step, on the same code in the same
// separate copy. So the employee may run them too; asking the owner first would protect nothing.
import { pipelineContainsShellGate } from '../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { DirectToolDispatchContext } from './pelago-direct-tool-dispatch'
import { isIsolatedWorkerTestExecutionCommand } from './pelago-direct-worker-checks'

export type WorkflowTestsQuestion = { sessionId: string; worktreeId?: string | null }

export async function mayRunWorkflowTests(
  runtime: Pick<OrcaRuntimeService, 'pelagoPipelines' | 'showManagedWorktree'>,
  { sessionId, worktreeId }: WorkflowTestsQuestion
): Promise<boolean> {
  if (!worktreeId) {
    return false
  }
  const host = runtime.pelagoPipelines
  const step = await host.findActiveStepBySession(sessionId)
  const run = step ? await host.getRun(step.runId) : null
  if (!run?.actsForOwner) {
    return false
  }
  const [definitions, worktree] = await Promise.all([
    host.listDefinitions(false),
    runtime.showManagedWorktree(`id:${worktreeId}`)
  ])
  const workflow = definitions.find(({ pipelineId }) => pipelineId === run.pipelineId)
  return Boolean(
    workflow && pipelineContainsShellGate(workflow.rootNode) && worktree && !worktree.isMainWorktree
  )
}

/** Whether the call only runs the project's tests or checks, inside a step of such a workflow. */
export async function isTestOfOwnWorkflow(
  toolName: string,
  args: Readonly<Record<string, unknown>>,
  ctx: Pick<
    DirectToolDispatchContext,
    'sessionId' | 'worktreeId' | 'actsForOwner' | 'pelagoDirectCollab'
  >
): Promise<boolean> {
  if (
    toolName !== 'run_shell' ||
    ctx.actsForOwner !== true ||
    typeof args.command !== 'string' ||
    !isIsolatedWorkerTestExecutionCommand(args.command)
  ) {
    return false
  }
  const ask = ctx.pelagoDirectCollab?.executionGovernance?.mayRunWorkflowTests
  return (
    (await ask?.({ sessionId: ctx.sessionId, worktreeId: ctx.worktreeId }).catch(() => false)) === true
  )
}
