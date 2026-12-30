import { describe, expect, it, vi } from 'vitest'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { rejectPipelineGate } from './pelago-proposal-gate'

function refuse(
  cursor: { pendingGateStepExecId?: string | null; pendingApprovalProposalId?: string | null },
  stepExecId: string | null
) {
  const decideGate = vi.fn(async () => undefined)
  const runtime = {
    pelagoPipelines: {
      getRun: async () => ({ status: 'input-required', pausedReason: 'gate_escalated', cursor }),
      engine: { decideGate }
    }
  }
  return rejectPipelineGate(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
    runtime as never as OrcaRuntimeService,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
    {
      proposalId: 'prop-1',
      payloadJson: JSON.stringify({ runId: 'prun-1', ...(stepExecId ? { expectedStepExecId: stepExecId } : {}) })
    } as PelagoGovernanceProposalRecord,
    null
  ).then(() => decideGate)
}

describe('a refusal in "waiting for me" ends the run it was asked for', () => {
  it('also when a step stopped by itself and no check is open', async () => {
    const waits = { pendingGateStepExecId: null, pendingApprovalProposalId: 'prop-1' }
    expect(await refuse(waits, 'step-1')).toHaveBeenCalledWith('prun-1', 'rejected', undefined)
  })

  it('and never one that waits for something else by now', async () => {
    const other = { pendingGateStepExecId: 'step-2', pendingApprovalProposalId: 'prop-1' }
    expect(await refuse(other, 'step-1')).not.toHaveBeenCalled()
    const later = { pendingGateStepExecId: null, pendingApprovalProposalId: 'prop-2' }
    expect(await refuse(later, 'step-1')).not.toHaveBeenCalled()
    expect(await refuse({}, 'step-1')).not.toHaveBeenCalled()
  })
})
