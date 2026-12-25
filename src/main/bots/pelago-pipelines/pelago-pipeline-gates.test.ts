// R1-31 unit tests: fail-closed `human_approval` simulation guard in `evaluatePipelineGate`.
import { describe, expect, it } from 'vitest'
import type { PelagoPipelineGateSpec } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { evaluatePipelineGate, type PipelineGateDeps } from './pelago-pipeline-gates'

const stubDeps: PipelineGateDeps = {
  getArtifact: async () => null,
  getManyArtifactSummaries: async () => [],
  checkSourceFreshness: async () => [],
  now: () => 1_750_000_000_000
}

const approvalGate: PelagoPipelineGateSpec = {
  kind: 'human_approval',
  title: 'Founder Alert Approval',
  timeoutMs: 60_000
}

describe('evaluatePipelineGate R1-31 fail-closed human_approval simulation', () => {
  it('simulates approval only when BOTH dryRunSinks === true AND simulateHumanApprovals === true', async () => {
    const approved = await evaluatePipelineGate(stubDeps, {
      gate: approvalGate,
      evalRoot: {},
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-gate-1',
      dryRunSinks: true,
      simulateHumanApprovals: true,
      baselineApprovalDecision: 'approved'
    })
    expect(approved.gateKind).toBe('human_approval')
    expect(approved.passed).toBe(true)
    expect(approved.simulated).toBe(true)
    expect(approved.decision).toBe('approved')
    expect(approved.reasonCode).toBe('dry_run_simulated_approval')
  })

  it('simulates rejection faithfully when baselineApprovalDecision === rejected', async () => {
    const rejected = await evaluatePipelineGate(stubDeps, {
      gate: approvalGate,
      evalRoot: {},
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-gate-2',
      dryRunSinks: true,
      simulateHumanApprovals: true,
      baselineApprovalDecision: 'rejected'
    })
    expect(rejected.gateKind).toBe('human_approval')
    expect(rejected.passed).toBe(false)
    expect(rejected.simulated).toBe(true)
    expect(rejected.decision).toBe('rejected')
    expect(rejected.reasonCode).toBe('dry_run_simulated_rejection')
  })

  it('FAILS CLOSED (returns awaiting_approval) when dryRunSinks is false even if simulateHumanApprovals is true', async () => {
    const liveRun = await evaluatePipelineGate(stubDeps, {
      gate: approvalGate,
      evalRoot: {},
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-gate-3',
      dryRunSinks: false,
      simulateHumanApprovals: true,
      baselineApprovalDecision: 'approved'
    })
    expect(liveRun.gateKind).toBe('human_approval')
    expect(liveRun.passed).toBe(false)
    expect(liveRun.simulated).toBeUndefined()
    expect(liveRun.reasonCode).toBe('awaiting_approval')
  })

  it('FAILS CLOSED (returns awaiting_approval) when simulateHumanApprovals is omitted or false', async () => {
    const noSimulate = await evaluatePipelineGate(stubDeps, {
      gate: approvalGate,
      evalRoot: {},
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-gate-4',
      dryRunSinks: true,
      simulateHumanApprovals: false
    })
    expect(noSimulate.passed).toBe(false)
    expect(noSimulate.simulated).toBeUndefined()
    expect(noSimulate.reasonCode).toBe('awaiting_approval')
  })
})
