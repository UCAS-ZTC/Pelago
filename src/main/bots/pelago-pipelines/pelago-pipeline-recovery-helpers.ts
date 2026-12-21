// Approval recovery helpers kept separate from run recovery to stay modular and under line limits.
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PipelineControlContext } from './pelago-pipeline-run-controls'

export async function findPendingApprovalStepForRecovery(
  store: ReturnType<PipelineControlContext['deps']['store']>,
  run: PelagoPipelineRun
): Promise<PelagoPipelineStepExecution | null> {
  const pendingId = run.cursor.pendingGateStepExecId
  const direct = pendingId ? await store.getStepExecution(pendingId) : null
  if (
    direct?.runId === run.runId &&
    direct.status === 'input-required' &&
    direct.gateResult?.gateKind === 'human_approval'
  ) {
    return direct
  }
  const steps = await store.listStepExecutions(run.runId)
  return (
    steps.find(
      (candidate) =>
        candidate.runId === run.runId &&
        candidate.nodeKind === 'gate_step' &&
        candidate.status === 'input-required' &&
        candidate.gateResult?.gateKind === 'human_approval'
    ) ?? null
  )
}

export async function ensureRecoveredApprovalProposal(
  ctx: PipelineControlContext,
  store: ReturnType<PipelineControlContext['deps']['store']>,
  pausedRun: PelagoPipelineRun,
  step: PelagoPipelineStepExecution
): Promise<void> {
  if (
    pausedRun.cursor.pendingApprovalProposalId ||
    pausedRun.dryRunSinks ||
    !ctx.deps.createApprovalProposal
  ) {
    return
  }
  const proposalId = await ctx.deps
    .createApprovalProposal({
      run: pausedRun,
      title: step.nodeTitle || 'Pipeline approval required',
      prompt: step.gateResult?.reason || 'Approve to continue pipeline.',
      stepExecId: step.stepExecId
    })
    .catch(() => null)
  if (!proposalId) {
    return
  }
  const linked = await store.updateRunState(pausedRun.runId, ['input-required'], {
    cursor: { ...pausedRun.cursor, pendingApprovalProposalId: proposalId },
    updatedAt: ctx.now()
  })
  if (!linked) {
    const latest = await store.getRun(pausedRun.runId)
    const decision =
      latest?.status === 'working' || latest?.status === 'completed' ? 'approved' : 'rejected'
    await ctx.deps
      .settleApprovalProposal?.(
        proposalId,
        decision,
        latest?.errorMessage ?? 'Pipeline run transitioned before recovered proposal linked.'
      )
      .catch(() => undefined)
  }
}
