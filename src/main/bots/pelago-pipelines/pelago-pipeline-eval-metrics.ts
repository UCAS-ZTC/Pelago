// Pure metrics & trajectory comparison calculators for Pelago SOP Pipeline Model-Swap Replay Eval.
import type {
  PelagoPipelineEvalAggregate,
  PelagoPipelineEvalCaseDiff,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { computeEvalOutputSimilarity } from './pelago-pipeline-eval-similarity'

export type SummarizedRunMetrics = {
  groundingRate: number | null
  gatesPassed: number
  gatesTotal: number
  skippedShellGates: number
  simulatedRemoteSteps: number
  simulatedRemoteNodeIds: string[]
  iterations: number
  durationMs: number
  costUsd: number
  sequence: string[]
}

function average(nums: readonly number[]): number | null {
  if (nums.length === 0) {
    return null
  }
  return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4))
}

export function summarizeRunMetrics(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[]
): SummarizedRunMetrics {
  const groundingRates = steps
    .filter((s) => s.nodeKind === 'agent_step')
    .map((s) => s.verification?.groundingRate)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const allGates = steps.filter((s) => s.nodeKind === 'gate_step' && s.gateResult)
  const skippedShellGates = allGates.filter(
    (s) => s.gateResult?.skipped === true || s.gateResult?.simulated === true
  ).length
  const realGates = allGates.filter(
    (s) => s.gateResult?.skipped !== true && s.gateResult?.simulated !== true
  )
  const gatesPassed = realGates.filter((s) => s.gateResult?.passed).length
  const simulatedRemotes = steps.filter(
    (s) =>
      s.nodeKind === 'remote_agent_step' &&
      (s.output?.dryRun === true || s.output?.simulated === true)
  )
  const maxIter = steps.reduce((acc, s) => Math.max(acc, s.iteration), 1)
  const durationMs = run.settledAt && run.startedAt ? Math.max(0, run.settledAt - run.startedAt) : 0
  const sequence = steps.map((s) => `${s.nodeId}:${s.status}`)
  return {
    groundingRate: average(groundingRates),
    gatesPassed,
    gatesTotal: realGates.length,
    skippedShellGates,
    simulatedRemoteSteps: simulatedRemotes.length,
    simulatedRemoteNodeIds: [...new Set(simulatedRemotes.map((s) => s.nodeId))],
    iterations: maxIter,
    durationMs,
    costUsd: run.totalCostUsd,
    sequence
  }
}

/** Computes order-aware LCS match ratio between baseline and candidate step trajectories. */
export function computeTrajectoryMatchRate(
  baselineSeq: readonly string[],
  candidateSeq: readonly string[]
): number {
  if (baselineSeq.length === 0 && candidateSeq.length === 0) {
    return 1
  }
  const m = baselineSeq.length
  const n = candidateSeq.length
  if (m === 0 || n === 0) {
    return 0
  }
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array<number>(n + 1).fill(0))
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      dp[i][j] =
        baselineSeq[i - 1] === candidateSeq[j - 1]
          ? dp[i - 1][j - 1] + 1
          : Math.max(dp[i - 1][j], dp[i][j - 1])
    }
  }
  return Number((dp[m][n] / Math.max(m, n)).toFixed(4))
}

export type EvalCaseDiffWithComparable = PelagoPipelineEvalCaseDiff & {
  comparableBaselineCost?: number
}

export function buildInitialEvalCase(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[]
): PelagoPipelineEvalCaseDiff {
  const m = summarizeRunMetrics(run, steps)
  const initial: EvalCaseDiffWithComparable = {
    baselineRunId: run.runId,
    candidateRunId: null,
    candidateStatus: 'submitted',
    baselineGroundingRate: m.groundingRate,
    candidateGroundingRate: null,
    groundingDelta: null,
    baselineGatesPassed: m.gatesPassed,
    baselineGatesTotal: m.gatesTotal,
    candidateGatesPassed: 0,
    candidateGatesTotal: 0,
    baselineIterations: m.iterations,
    candidateIterations: 0,
    trajectoryMatchRate: 0,
    outputSimilarityScore: null,
    skippedShellGates: 0,
    simulatedRemoteSteps: 0,
    baselineDurationMs: m.durationMs,
    candidateDurationMs: 0,
    baselineCostUsd: m.costUsd,
    comparableBaselineCost: m.costUsd,
    candidateCostUsd: 0,
    costSavingsPct: null,
    errorMessage: null
  }
  return initial
}

export function buildSettledEvalCase(
  prev: PelagoPipelineEvalCaseDiff,
  baseMetrics: SummarizedRunMetrics,
  settled: PelagoPipelineRun,
  candSteps: readonly PelagoPipelineStepExecution[],
  baselineContext?: {
    run: PelagoPipelineRun
    steps: readonly PelagoPipelineStepExecution[]
  }
): PelagoPipelineEvalCaseDiff {
  const candMetrics = summarizeRunMetrics(settled, candSteps)
  const groundingDelta =
    baseMetrics.groundingRate !== null && candMetrics.groundingRate !== null
      ? Number((candMetrics.groundingRate - baseMetrics.groundingRate).toFixed(4))
      : null
  // Exclude baseline costs of remote A2A steps that were dry-run simulated so savings are never inflated.
  let comparableBaselineCost = baseMetrics.costUsd
  if (candMetrics.simulatedRemoteNodeIds.length > 0 && baselineContext) {
    const simSet = new Set(candMetrics.simulatedRemoteNodeIds)
    const excludedCost = baselineContext.steps
      .filter((s) => s.nodeKind === 'remote_agent_step' && simSet.has(s.nodeId))
      .reduce((sum, s) => sum + s.costUsd, 0)
    comparableBaselineCost = Math.max(0, Number((baseMetrics.costUsd - excludedCost).toFixed(6)))
  }
  const costSavingsPct =
    comparableBaselineCost > 0
      ? Number(
          (
            ((comparableBaselineCost - candMetrics.costUsd) / comparableBaselineCost) *
            100
          ).toFixed(1)
        )
      : null
  const outputSimilarityScore =
    baselineContext && settled.status === 'completed'
      ? computeEvalOutputSimilarity(baselineContext.run, baselineContext.steps, settled, candSteps)
      : settled.status === 'failed' || settled.status === 'canceled'
        ? 0
        : null
  const settledCase: EvalCaseDiffWithComparable = {
    ...prev,
    candidateRunId: settled.runId,
    candidateStatus: settled.status,
    candidateGroundingRate: candMetrics.groundingRate,
    groundingDelta,
    candidateGatesPassed: candMetrics.gatesPassed,
    candidateGatesTotal: candMetrics.gatesTotal,
    candidateIterations: candMetrics.iterations,
    trajectoryMatchRate: computeTrajectoryMatchRate(baseMetrics.sequence, candMetrics.sequence),
    outputSimilarityScore,
    skippedShellGates: candMetrics.skippedShellGates,
    simulatedRemoteSteps: candMetrics.simulatedRemoteSteps,
    candidateDurationMs: candMetrics.durationMs,
    comparableBaselineCost,
    candidateCostUsd: candMetrics.costUsd,
    costSavingsPct,
    errorMessage: settled.errorMessage
  }
  return settledCase
}

export function aggregateEvalCases(
  cases: readonly PelagoPipelineEvalCaseDiff[]
): PelagoPipelineEvalAggregate {
  const settled = cases.filter(
    (c) => c.candidateStatus !== 'submitted' && c.candidateStatus !== 'working'
  )
  const completedCount = cases.filter((c) => c.candidateStatus === 'completed').length
  const groundingDeltas = settled
    .map((c) => c.groundingDelta)
    .filter((v): v is number => v !== null)
  const baseGatesTotal = settled.reduce((s, c) => s + c.baselineGatesTotal, 0)
  const baseGatesPassed = settled.reduce((s, c) => s + c.baselineGatesPassed, 0)
  const candGatesTotal = settled.reduce((s, c) => s + c.candidateGatesTotal, 0)
  const candGatesPassed = settled.reduce((s, c) => s + c.candidateGatesPassed, 0)
  const totalBaseCost = settled.reduce((s, c) => {
    const rawComp: unknown = Reflect.get(c, 'comparableBaselineCost')
    const comp =
      typeof rawComp === 'number' && Number.isFinite(rawComp) ? rawComp : c.baselineCostUsd
    return s + comp
  }, 0)
  const totalCandCost = settled.reduce((s, c) => s + c.candidateCostUsd, 0)
  const savingsPct =
    totalBaseCost > 0
      ? Number((((totalBaseCost - totalCandCost) / totalBaseCost) * 100).toFixed(1))
      : null
  const avgIterDelta =
    settled.length > 0
      ? Number(
          (
            settled.reduce((s, c) => s + (c.candidateIterations - c.baselineIterations), 0) /
            settled.length
          ).toFixed(2)
        )
      : 0
  const avgTraj =
    settled.length > 0
      ? Number((settled.reduce((s, c) => s + c.trajectoryMatchRate, 0) / settled.length).toFixed(4))
      : 0
  const simScores = settled
    .map((c) => c.outputSimilarityScore)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const skippedShellGatesTotal = settled.reduce((s, c) => s + (c.skippedShellGates ?? 0), 0)
  const simulatedRemoteStepsTotal = settled.reduce((s, c) => s + (c.simulatedRemoteSteps ?? 0), 0)
  const avgLatencyDelta =
    settled.length > 0
      ? Math.round(
          settled.reduce((s, c) => s + (c.candidateDurationMs - c.baselineDurationMs), 0) /
            settled.length
        )
      : 0

  return {
    completedCases: completedCount,
    totalCases: cases.length,
    avgGroundingDelta: average(groundingDeltas),
    baselineGatePassRate:
      baseGatesTotal > 0 ? Number((baseGatesPassed / baseGatesTotal).toFixed(4)) : null,
    candidateGatePassRate:
      candGatesTotal > 0 ? Number((candGatesPassed / candGatesTotal).toFixed(4)) : null,
    avgIterationsDelta: avgIterDelta,
    avgTrajectoryMatchRate: avgTraj,
    avgOutputSimilarityScore: average(simScores),
    skippedShellGatesTotal,
    simulatedRemoteStepsTotal,
    totalBaselineCostUsd: Number(totalBaseCost.toFixed(6)),
    totalCandidateCostUsd: Number(totalCandCost.toFixed(6)),
    totalCostSavingsPct: savingsPct,
    avgLatencyDeltaMs: avgLatencyDelta
  }
}
