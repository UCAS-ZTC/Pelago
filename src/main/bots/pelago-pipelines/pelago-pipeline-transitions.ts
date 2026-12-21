// Applied inside one SQLite transaction in the bots worker. External notifications
// and proposal decisions are issued by the engine only after commit.
import type {
  PelagoPipelineCursor,
  PelagoPipelineRun,
  PelagoPipelineTrajectoryEvent
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoTaskState } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoPipelineRunPatch, PelagoPipelinesStore } from './pelago-pipelines-store'

type GateDecision = { decision: 'approved' | 'rejected'; reason: string; note?: string }
export type RunTransition = {
  from: PelagoTaskState[]
  patch: PelagoPipelineRunPatch
  event: Omit<PelagoPipelineTrajectoryEvent, 'seq'>
  gate?: GateDecision
  closeSteps?: { status: 'failed' | 'canceled'; reason: string; includeWaiting?: boolean }
}

function recordDecision(
  store: PelagoPipelinesStore,
  previous: PelagoPipelineRun,
  event: RunTransition['event'],
  gate: GateDecision
): void {
  const { stepExecId, createdAt: now } = event
  if (!stepExecId || previous.cursor.pendingGateStepExecId !== stepExecId) {
    throw new Error('Pending gate changed before the decision was committed.')
  }
  const step = store.getStepExecution(stepExecId)
  if (!step || step.runId !== previous.runId || step.nodeKind !== 'gate_step') {
    throw new Error('Pending gate step is missing or belongs to a different run.')
  }
  const approved = gate.decision === 'approved'
  const result = step.gateResult
  const updated = store.updateStepExecutionStatus(stepExecId, ['input-required', 'failed'], {
    status: approved ? 'completed' : 'failed',
    gateResult: {
      ...(result ?? { gateKind: 'human_approval' }),
      // Original evaluation metadata describes the pre-decision result.
      reasonCode: undefined,
      reasonParams: undefined,
      passed: approved,
      decision: gate.decision,
      ...(gate.note ? { decisionNote: gate.note } : {}),
      reason: gate.reason,
      evaluatedAt: now
    },
    // Preserve captured JSON from a real check. Synthetic gate output is
    // restored into stepsById on resume and must match the final decision.
    ...(result?.capturedJson && typeof result.capturedJson === 'object' && !Array.isArray(result.capturedJson)
      ? {}
      : { output: { ...step.output, passed: approved, reason: gate.reason } }),
    feedback: gate.note ?? null,
    errorMessage: approved ? null : gate.reason,
    finishedAt: now,
    updatedAt: now
  })
  if (!updated) {
    throw new Error('Pending gate step was already settled.')
  }
}

export function applyRunTransition(
  store: PelagoPipelinesStore,
  { from, patch, event, gate, closeSteps }: RunTransition
): { run: PelagoPipelineRun; previousCursor: PelagoPipelineCursor } | null {
  const previous = store.getRun(event.runId)
  if (!previous || !from.includes(previous.status)) {
    return null
  }
  if (patch.status === 'canceled') {
    patch = {
      ...patch,
      pauseRequested: false,
      cursor: {
        ...previous.cursor,
        pendingGateStepExecId: null,
        pendingGateNodeId: null,
        pendingApprovalProposalId: null,
        pendingApprovalTimeoutAt: null
      }
    }
  }
  const run = store.updateRunState(previous.runId, from, patch)
  if (!run) {
    return null
  }
  if (gate) {
    recordDecision(store, previous, event, gate)
  }
  if (closeSteps) {
    store.settleActiveStepsForRun(
      run.runId,
      closeSteps.status,
      closeSteps.reason,
      event.createdAt,
      closeSteps.includeWaiting
    )
  }
  store.appendTrajectory(event)
  return { run, previousCursor: previous.cursor }
}
