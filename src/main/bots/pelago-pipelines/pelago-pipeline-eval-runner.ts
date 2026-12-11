// 1-Click Model-Swap Replay Eval runner: replays 1-5 real historical runs in `dryRunSinks` sandbox & diffs quality/cost.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineEvalAggregate,
  PelagoPipelineEvalCaseDiff,
  PelagoPipelineEvalReport,
  PelagoPipelineModelOverride,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoPipelineEngine } from './pelago-pipeline-engine'
import type { PelagoPipelinesRemote } from './pelago-pipelines-ops'

function average(nums: readonly number[]): number | null {
  if (nums.length === 0) {
    return null
  }
  return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4))
}

function summarizeRunMetrics(
  run: PelagoPipelineRun,
  steps: readonly PelagoPipelineStepExecution[]
) {
  const groundingRates = steps
    .filter((s) => s.nodeKind === 'agent_step')
    .map((s) => s.verification?.groundingRate)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const gates = steps.filter((s) => s.nodeKind === 'gate_step' && s.gateResult)
  const gatesPassed = gates.filter((s) => s.gateResult?.passed).length
  const maxIter = steps.reduce((acc, s) => Math.max(acc, s.iteration), 1)
  const durationMs = run.settledAt && run.startedAt ? Math.max(0, run.settledAt - run.startedAt) : 0
  const sequence = steps.map((s) => `${s.nodeId}:${s.status}`)
  return {
    groundingRate: average(groundingRates),
    gatesPassed,
    gatesTotal: gates.length,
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
  const totalBaseCost = settled.reduce((s, c) => s + c.baselineCostUsd, 0)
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
    totalBaselineCostUsd: Number(totalBaseCost.toFixed(6)),
    totalCandidateCostUsd: Number(totalCandCost.toFixed(6)),
    totalCostSavingsPct: savingsPct,
    avgLatencyDeltaMs: avgLatencyDelta
  }
}

export class PelagoPipelineEvalRunner {
  constructor(
    private readonly deps: {
      store: () => PelagoPipelinesRemote
      engine: PelagoPipelineEngine
      notifyChanged: () => void
      now?: () => number
    }
  ) {}

  private now = () => (this.deps.now ? this.deps.now() : Date.now())

  async startComparison(input: {
    pipelineId: string
    baselineRunIds: readonly string[]
    overrides: PelagoPipelineModelOverride[]
    skipShellGates?: boolean
    actsForOwner: boolean
    initiatedByBotId?: string | null
  }): Promise<PelagoPipelineEvalReport> {
    const store = this.deps.store()
    const def = await store.getDefinition(input.pipelineId)
    if (!def) {
      throw new Error(`Pipeline not found: ${input.pipelineId}`)
    }
    const uniqueIds = [...new Set(input.baselineRunIds)].slice(0, 5)
    const baselines: { run: PelagoPipelineRun; steps: PelagoPipelineStepExecution[] }[] = []
    for (const runId of uniqueIds) {
      const run = await store.getRun(runId)
      if (!run || run.pipelineId !== def.pipelineId) {
        throw new Error(`Baseline run "${runId}" not found for pipeline "${def.pipelineId}".`)
      }
      const steps = await store.listStepExecutions(runId)
      baselines.push({ run, steps })
    }

    const now = this.now()
    const initialCases: PelagoPipelineEvalCaseDiff[] = baselines.map(({ run, steps }) => {
      const m = summarizeRunMetrics(run, steps)
      return {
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
        baselineDurationMs: m.durationMs,
        candidateDurationMs: 0,
        baselineCostUsd: m.costUsd,
        candidateCostUsd: 0,
        costSavingsPct: null,
        errorMessage: null
      }
    })

    const report: PelagoPipelineEvalReport = {
      evalId: `peval_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      pipelineId: def.pipelineId,
      pipelineName: def.name,
      status: 'working',
      overrides: input.overrides,
      cases: initialCases,
      aggregate: aggregateEvalCases(initialCases),
      createdAt: now,
      updatedAt: now,
      settledAt: null
    }
    await store.saveEvalReport(report)
    this.deps.notifyChanged()

    void this.executeComparisonAsync(report, baselines, {
      skipShellGates: input.skipShellGates !== false,
      actsForOwner: input.actsForOwner,
      initiatedByBotId: input.initiatedByBotId ?? null
    })
    return report
  }

  private async executeComparisonAsync(
    report: PelagoPipelineEvalReport,
    baselines: readonly { run: PelagoPipelineRun; steps: PelagoPipelineStepExecution[] }[],
    options: { skipShellGates: boolean; actsForOwner: boolean; initiatedByBotId: string | null }
  ): Promise<void> {
    const store = this.deps.store()
    const cases = [...report.cases]
    try {
      for (let i = 0; i < baselines.length; i += 1) {
        const base = baselines[i]!
        const baseMetrics = summarizeRunMetrics(base.run, base.steps)
        try {
          const started = await this.deps.engine.startRun({
            pipelineId: report.pipelineId,
            input: base.run.input,
            worktreeId: base.run.worktreeId,
            triggerKind: 'eval_replay',
            provenance: options.actsForOwner ? 'owner' : 'external',
            actsForOwner: options.actsForOwner,
            initiatedByBotId: options.initiatedByBotId,
            dryRunSinks: true,
            skipShellGates: options.skipShellGates,
            modelOverrides: report.overrides
          })
          cases[i] = { ...cases[i]!, candidateRunId: started.runId, candidateStatus: 'working' }
          await store.saveEvalReport({
            ...report,
            cases,
            aggregate: aggregateEvalCases(cases),
            updatedAt: this.now()
          })
          this.deps.notifyChanged()

          let settled = (await this.deps.engine.waitForRun(started.runId)) ?? started
          if (settled.status === 'input-required') {
            const canceled = await this.deps.engine
              .cancelRun(settled.runId, 'Auto-canceled dry-run eval case awaiting human input.')
              .catch(() => null)
            settled = canceled ?? settled
          }
          const candSteps = await store.listStepExecutions(settled.runId)
          const candMetrics = summarizeRunMetrics(settled, candSteps)
          const groundingDelta =
            baseMetrics.groundingRate !== null && candMetrics.groundingRate !== null
              ? Number((candMetrics.groundingRate - baseMetrics.groundingRate).toFixed(4))
              : null
          const costSavingsPct =
            baseMetrics.costUsd > 0
              ? Number(
                  (
                    ((baseMetrics.costUsd - candMetrics.costUsd) / baseMetrics.costUsd) *
                    100
                  ).toFixed(1)
                )
              : null
          cases[i] = {
            ...cases[i]!,
            candidateRunId: settled.runId,
            candidateStatus: settled.status,
            candidateGroundingRate: candMetrics.groundingRate,
            groundingDelta,
            candidateGatesPassed: candMetrics.gatesPassed,
            candidateGatesTotal: candMetrics.gatesTotal,
            candidateIterations: candMetrics.iterations,
            trajectoryMatchRate: computeTrajectoryMatchRate(
              baseMetrics.sequence,
              candMetrics.sequence
            ),
            candidateDurationMs: candMetrics.durationMs,
            candidateCostUsd: candMetrics.costUsd,
            costSavingsPct,
            errorMessage: settled.errorMessage
          }
        } catch (error) {
          cases[i] = {
            ...cases[i]!,
            candidateStatus: 'failed',
            errorMessage: error instanceof Error ? error.message : String(error)
          }
        }
        await store.saveEvalReport({
          ...report,
          cases,
          aggregate: aggregateEvalCases(cases),
          updatedAt: this.now()
        })
        this.deps.notifyChanged()
      }

      const doneAt = this.now()
      const allCompleted = cases.length > 0 && cases.every((c) => c.candidateStatus === 'completed')
      await store.saveEvalReport({
        ...report,
        status: allCompleted ? 'completed' : 'failed',
        cases,
        aggregate: aggregateEvalCases(cases),
        updatedAt: doneAt,
        settledAt: doneAt
      })
      this.deps.notifyChanged()
    } catch (error) {
      console.warn('[pelago-pipelines] eval comparison crashed', error)
      const doneAt = this.now()
      await store
        .saveEvalReport({
          ...report,
          status: 'failed',
          cases,
          aggregate: aggregateEvalCases(cases),
          updatedAt: doneAt,
          settledAt: doneAt
        })
        .catch(() => undefined)
      this.deps.notifyChanged()
    }
  }
}
