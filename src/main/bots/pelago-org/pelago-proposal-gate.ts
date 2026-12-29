// What answering a pipeline's approval gate does to the run that waits at it.
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

function extractGateRunId(payloadJson: string): { runId: string; expectedStepExecId: string } {
  try {
    const raw: unknown = JSON.parse(payloadJson)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const rec = raw as Record<string, unknown>
      return {
        runId: typeof rec.runId === 'string' ? rec.runId.trim() : '',
        expectedStepExecId:
          typeof rec.expectedStepExecId === 'string' ? rec.expectedStepExecId.trim() : ''
      }
    }
  } catch {
    // Malformed payload JSON falls through cleanly.
  }
  return { runId: '', expectedStepExecId: '' }
}

/** An approval came too late: closes the request when its run no longer waits. */
export async function closeExpiredPipelineGate(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord
): Promise<void> {
  const runId = extractGateRunId(proposal.payloadJson).runId
  const latestRun = runId ? await runtime.pelagoPipelines.getRun(runId).catch(() => null) : null
  if (latestRun?.status === 'input-required') {
    return
  }
  const closed = await runtime.pelagoOrg
    .decideProposal(
      proposal.proposalId,
      'rejected',
      'Pipeline gate expired or no longer awaiting approval.',
      { silent: true }
    )
    .catch(() => null)
  if (closed) {
    runtime.pelagoOrg.notifyProposalDecided(closed)
  }
}

/** Stops the run at its gate. Throws only while the run still waits there. */
export async function rejectPipelineGate(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord,
  note: string | null | undefined
): Promise<void> {
  const { runId, expectedStepExecId } = extractGateRunId(proposal.payloadJson)
  if (!runId) {
    return
  }
  try {
    const liveRun = await runtime.pelagoPipelines.getRun(runId)
    const matchingGate =
      liveRun &&
      liveRun.status === 'input-required' &&
      (liveRun.pausedReason === 'human_approval' || liveRun.pausedReason === 'gate_escalated') &&
      (!liveRun.cursor.pendingApprovalProposalId ||
        liveRun.cursor.pendingApprovalProposalId === proposal.proposalId) &&
      // A step that stopped by itself (its tool was not used) waits without an open check of its own.
      (liveRun.cursor.pendingGateStepExecId
        ? liveRun.cursor.pendingGateStepExecId === expectedStepExecId
        : !expectedStepExecId || liveRun.cursor.pendingApprovalProposalId === proposal.proposalId)
    if (matchingGate) {
      await runtime.pelagoPipelines.engine.decideGate(runId, 'rejected', note ?? undefined)
    }
  } catch (error) {
    const latestRun = await runtime.pelagoPipelines.getRun(runId).catch(() => null)
    // A run that timed out or settled leaves the request closed as rejected instead of zombie pending.
    if (latestRun?.status === 'input-required') {
      throw error
    }
  }
}
