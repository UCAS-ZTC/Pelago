// Pause settlement handler (human_approval proposal, loop escalation bot notify, timeout scheduling, event emit).
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoPipelineEngineDeps, PipelinePauseSignal } from './pelago-pipeline-signals'

export async function settlePausedPipelineRun(args: {
  deps: PelagoPipelineEngineDeps
  claimed: PelagoPipelineRun
  def: PelagoPipelineDefinition
  error: PipelinePauseSignal
  ts: number
  emitIfLive: (
    type: string,
    payload: Record<string, unknown>,
    result: Record<string, unknown>
  ) => Promise<void>
}): Promise<PelagoPipelineRun> {
  const { deps, claimed, def, error, ts, emitIfLive } = args
  const store = deps.store()
  // Persist 'input-required' BEFORE creating external proposals so a concurrent cancelPipelineRun
  // either wins the CAS before proposal creation or forces immediate cleanup when linking fails.
  const paused = await store.updateRunState(claimed.runId, ['working'], {
    status: 'input-required',
    pausedReason: error.reason,
    pauseRequested: false,
    state: claimed.state,
    cursor: claimed.cursor,
    artifactIds: claimed.artifactIds,
    totalCostUsd: claimed.totalCostUsd,
    updatedAt: ts
  })
  if (!paused) {
    return (await store.getRun(claimed.runId)) ?? claimed
  }
  let currentPaused = paused
  if (
    (error.reason === 'human_approval' || error.reason === 'gate_escalated') &&
    deps.createApprovalProposal &&
    !claimed.dryRunSinks &&
    !error.options?.skipApprovalProposal
  ) {
    const proposalId = await deps
      .createApprovalProposal({
        run: currentPaused,
        title:
          error.approvalTitle ??
          (error.reason === 'gate_escalated'
            ? 'Pipeline escalation review'
            : 'Pipeline approval required'),
        prompt:
          error.approvalPrompt ??
          (error.reason === 'gate_escalated'
            ? error.message
            : 'Approve to continue pipeline.'),
        stepExecId: error.stepExecId
      })
      .catch(() => null)
    if (proposalId) {
      claimed.cursor.pendingApprovalProposalId = proposalId
      const linked = await store.updateRunState(claimed.runId, ['input-required'], {
        cursor: claimed.cursor,
        updatedAt: ts
      })
      if (!linked) {
        const latest = await store.getRun(claimed.runId)
        const decision =
          latest?.status === 'working' || latest?.status === 'completed' ? 'approved' : 'rejected'
        const reason =
          latest?.errorMessage ??
          `Pipeline run transitioned to ${latest?.status ?? 'non-paused'} before proposal linked.`
        await deps.settleApprovalProposal?.(proposalId, decision, reason).catch(() => undefined)
        return latest ?? currentPaused
      }
      currentPaused = linked
    }
  }
  let escalationSummary: string | null = null
  if (
    error.reason === 'gate_escalated' &&
    error.options?.escalateBotTarget &&
    deps.notifyEscalationBot &&
    !claimed.dryRunSinks
  ) {
    escalationSummary = await deps
      .notifyEscalationBot({
        run: currentPaused,
        botTarget: error.options.escalateBotTarget,
        loopNodeId: error.options.escalateLoopNodeId ?? claimed.cursor.activeNodeId ?? '',
        loopTitle: error.options.escalateLoopTitle ?? error.approvalTitle ?? 'Loop',
        feedback: error.approvalPrompt ?? error.message,
        maxIterations: error.options.escalateMaxIterations ?? 1
      })
      .catch(() => null)
  }
  const approvalTimeoutAt = claimed.cursor.pendingApprovalTimeoutAt ?? null
  await store.appendTrajectory({
    eventId: `ptraj_${randomUUID().slice(0, 12)}`,
    runId: claimed.runId,
    stepExecId: error.stepExecId ?? null,
    nodeId: claimed.cursor.activeNodeId ?? null,
    iteration: null,
    kind: 'run_paused',
    summary: `Paused (${error.reason}): ${error.approvalPrompt ?? error.message}${escalationSummary ? ` · ${escalationSummary}` : ''}`,
    data: {
      pausedReason: error.reason,
      ...(approvalTimeoutAt ? { timeoutAt: approvalTimeoutAt } : {}),
      ...(escalationSummary ? { escalationSummary } : {})
    },
    createdAt: ts
  })
  if (error.reason === 'human_approval' && approvalTimeoutAt) {
    deps.onApprovalTimeoutScheduled?.(approvalTimeoutAt)
  }
  deps.notifyChanged()
  await emitIfLive(
    'pipeline.run.paused',
    {
      pausedReason: error.reason,
      pipelineName: def.name,
      title: error.approvalTitle ?? def.name,
      prompt: error.approvalPrompt ?? error.message,
      ...(error.options?.skipApprovalProposal ? { skipApprovalProposal: true } : {}),
      ...(claimed.cursor.pendingApprovalProposalId
        ? { approvalProposalId: claimed.cursor.pendingApprovalProposalId }
        : {}),
      ...(approvalTimeoutAt ? { timeoutAt: approvalTimeoutAt } : {})
    },
    {
      ok: false,
      status: 'input-required',
      pausedReason: error.reason,
      title: error.approvalTitle ?? def.name,
      prompt: error.approvalPrompt ?? error.message
    }
  )
  return currentPaused
}
