// 1-Click Model-Swap Replay Eval runner: replays 1-5 real historical runs in `dryRunSinks` sandbox & diffs quality/cost.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineEvalAggregate,
  PelagoPipelineEvalCaseDiff,
  PelagoPipelineEvalReport,
  PelagoPipelineEvalSimulatedApprovalMetrics,
  PelagoPipelineModelOverride,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoPipelineEngine } from './pelago-pipeline-engine'
import {
  aggregateEvalCases,
  buildInitialEvalCase,
  buildSettledEvalCase,
  computeTrajectoryMatchRate,
  summarizeRunMetrics
} from './pelago-pipeline-eval-metrics'
import { clearEvalHumanApprovalContext, registerEvalHumanApprovalContext } from './pelago-pipeline-run-lifecycle'
import type { PelagoPipelinesRemote } from './pelago-pipelines-ops'

export { aggregateEvalCases, computeTrajectoryMatchRate }

type EvalCaseWithApprovals = PelagoPipelineEvalCaseDiff &
  Pick<PelagoPipelineEvalSimulatedApprovalMetrics, 'simulatedHumanApprovalCount'>

type EvalAggregateWithApprovals = PelagoPipelineEvalAggregate &
  Pick<PelagoPipelineEvalSimulatedApprovalMetrics, 'simulatedHumanApprovalsTotal'>

function extractBaselineApprovalDecisions(
  steps: readonly PelagoPipelineStepExecution[]
): Record<string, 'approved' | 'rejected'> {
  const decisions: Record<string, 'approved' | 'rejected'> = {}
  for (const step of steps) {
    if (step.nodeKind !== 'gate_step' || step.gateResult?.gateKind !== 'human_approval') {
      continue
    }
    if (step.gateResult.decision === 'approved' || step.gateResult.decision === 'rejected') {
      decisions[step.nodeId] = step.gateResult.decision
    } else if (step.status === 'completed') {
      decisions[step.nodeId] = 'approved'
    } else if (step.status === 'failed') {
      decisions[step.nodeId] = 'rejected'
    }
  }
  return decisions
}

function aggregateWithSimulatedApprovals(
  cases: readonly EvalCaseWithApprovals[]
): EvalAggregateWithApprovals {
  const base = aggregateEvalCases(cases)
  const settled = cases.filter(
    (c) => c.candidateStatus !== 'submitted' && c.candidateStatus !== 'working'
  )
  const simulatedHumanApprovalsTotal = settled.reduce(
    (sum, c) => sum + (c.simulatedHumanApprovalCount ?? 0),
    0
  )
  return simulatedHumanApprovalsTotal > 0 ? { ...base, simulatedHumanApprovalsTotal } : base
}

export class PelagoPipelineEvalRunner {
  private readonly abortController = new AbortController()
  private readonly activeCandidateRunIds = new Set<string>()
  private readonly activeEvalIds = new Set<string>()
  private disposed = false

  constructor(
    private readonly deps: {
      store: () => PelagoPipelinesRemote
      engine: PelagoPipelineEngine
      notifyChanged: () => void
      now?: () => number
    }
  ) {}

  private now = () => (this.deps.now ? this.deps.now() : Date.now())

  hasActiveEval(evalId: string): boolean { return this.activeEvalIds.has(evalId) }

  dispose(): void {
    if (this.disposed) { return }
    this.disposed = true
    this.abortController.abort(new Error('Pipeline eval runner disposed.'))
    for (const runId of this.activeCandidateRunIds) {
      void this.deps.engine.cancelRun(runId, 'Host shutting down while eval replay was running.').catch(() => undefined)
    }
    this.activeCandidateRunIds.clear()
    this.activeEvalIds.clear()
  }

  async startComparison(input: {
    pipelineId: string
    baselineRunIds: readonly string[]
    overrides: PelagoPipelineModelOverride[]
    skipShellGates?: boolean
    simulateHumanApprovals?: boolean
    actsForOwner: boolean
    initiatedByBotId?: string | null
  }): Promise<PelagoPipelineEvalReport> {
    if (this.disposed) {
      throw new Error('Pipeline eval runner has been disposed.')
    }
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
      if (run.cursor.trialOfRevision !== undefined) {
        throw new Error('A trial run cannot be compared: it ran a plan, not the saved workflow.')
      }
      const steps = await store.listStepExecutions(runId)
      baselines.push({ run, steps })
    }

    const now = this.now()
    const initialCases: EvalCaseWithApprovals[] = baselines.map(({ run, steps }) =>
      buildInitialEvalCase(run, steps)
    )

    const report: PelagoPipelineEvalReport = {
      evalId: `peval_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      pipelineId: def.pipelineId,
      pipelineName: def.name,
      status: 'working',
      overrides: input.overrides,
      cases: initialCases,
      aggregate: aggregateWithSimulatedApprovals(initialCases),
      createdAt: now,
      updatedAt: now,
      settledAt: null
    }
    await store.saveEvalReport(report)
    this.deps.notifyChanged()

    this.activeEvalIds.add(report.evalId)
    void this.executeComparisonAsync(report, baselines, {
      skipShellGates: input.skipShellGates !== false,
      simulateHumanApprovals: input.simulateHumanApprovals !== false,
      actsForOwner: input.actsForOwner,
      initiatedByBotId: input.initiatedByBotId ?? null
    })
    return report
  }

  private async executeComparisonAsync(
    report: PelagoPipelineEvalReport,
    baselines: readonly { run: PelagoPipelineRun; steps: PelagoPipelineStepExecution[] }[],
    options: {
      skipShellGates: boolean
      simulateHumanApprovals: boolean
      actsForOwner: boolean
      initiatedByBotId: string | null
    }
  ): Promise<void> {
    const store = this.deps.store()
    const cases: EvalCaseWithApprovals[] = [...report.cases]
    const isAborted = (): boolean => this.disposed || this.abortController.signal.aborted
    try {
      for (let i = 0; i < baselines.length; i += 1) {
        if (isAborted()) { break }
        const base = baselines[i]!
        const baseMetrics = summarizeRunMetrics(base.run, base.steps)
        const evalCorrelationId = `peval_corr_${report.evalId}_${i}_${randomUUID().slice(0, 8)}`
        let activeRunId: string | null = null
        if (options.simulateHumanApprovals) {
          registerEvalHumanApprovalContext(evalCorrelationId, {
            simulateHumanApprovals: true,
            baselineDecisionsByNodeId: extractBaselineApprovalDecisions(base.steps)
          })
        }
        try {
          const isPureOwnerBaseline =
            options.actsForOwner &&
            options.initiatedByBotId === null &&
            base.run.triggerKind === 'owner' &&
            base.run.provenance === 'owner' &&
            base.run.actsForOwner &&
            base.run.initiatedByBotId === null &&
            base.run.parentRunId === null
          const started = await this.deps.engine.startRun({
            pipelineId: report.pipelineId,
            input: base.run.input,
            worktreeId: base.run.worktreeId,
            triggerKind: 'eval_replay',
            provenance: isPureOwnerBaseline ? 'owner' : base.run.provenance,
            actsForOwner: isPureOwnerBaseline,
            initiatedByBotId: isPureOwnerBaseline ? null : (base.run.initiatedByBotId ?? '__non_owner_baseline__'),
            pureOwnerBaselineReplay: isPureOwnerBaseline,
            correlationId: evalCorrelationId,
            dryRunSinks: true,
            skipShellGates: options.skipShellGates,
            modelOverrides: report.overrides
          })
          activeRunId = started.runId
          this.activeCandidateRunIds.add(started.runId)
          if (isAborted()) {
            await this.deps.engine.cancelRun(started.runId, 'Host shutting down while eval replay was running.').catch(() => undefined)
            break
          }
          cases[i] = { ...cases[i]!, candidateRunId: started.runId, candidateStatus: 'working' }
          await store.saveEvalReport({ ...report, cases, aggregate: aggregateWithSimulatedApprovals(cases), updatedAt: this.now() }).catch(() => undefined)
          if (!isAborted()) { this.deps.notifyChanged() }

          let settled = (await this.deps.engine.waitForRun(started.runId)) ?? started
          if (isAborted()) { break }
          if (settled.status === 'input-required') {
            const canceled = await this.deps.engine
              .cancelRun(settled.runId, 'Auto-canceled dry-run eval case awaiting human input.')
              .catch(() => null)
            settled = canceled ?? settled
          }
          const candSteps = await store.listStepExecutions(settled.runId)
          const settledCase = buildSettledEvalCase(cases[i]!, baseMetrics, settled, candSteps, base)
          const skippedShellOnly = candSteps.filter(
            (s) => s.nodeKind === 'gate_step' && s.gateResult?.gateKind === 'shell' && (s.gateResult.skipped === true || s.gateResult.simulated === true)
          ).length
          const simulatedHumanApprovalCount = candSteps.filter(
            (s) => s.nodeKind === 'gate_step' && s.gateResult?.gateKind === 'human_approval' && s.gateResult.simulated === true
          ).length
          cases[i] = {
            ...settledCase,
            skippedShellGates: skippedShellOnly,
            ...(simulatedHumanApprovalCount > 0 ? { simulatedHumanApprovalCount } : {})
          }
        } catch (error) {
          if (isAborted()) { break }
          cases[i] = { ...cases[i]!, candidateStatus: 'failed', errorMessage: error instanceof Error ? error.message : String(error) }
        } finally {
          clearEvalHumanApprovalContext(evalCorrelationId)
          if (activeRunId) { this.activeCandidateRunIds.delete(activeRunId) }
        }
        if (isAborted()) { break }
        await store.saveEvalReport({ ...report, cases, aggregate: aggregateWithSimulatedApprovals(cases), updatedAt: this.now() })
        this.deps.notifyChanged()
      }

      if (isAborted()) { return }
      const doneAt = this.now()
      const allCompleted = cases.length > 0 && cases.every((c) => c.candidateStatus === 'completed')
      await store.saveEvalReport({
        ...report, status: allCompleted ? 'completed' : 'failed', cases,
        aggregate: aggregateWithSimulatedApprovals(cases), updatedAt: doneAt, settledAt: doneAt
      })
      this.deps.notifyChanged()
    } catch (error) {
      if (isAborted()) { return }
      console.warn('[pelago-pipelines] eval comparison crashed', error)
      const doneAt = this.now()
      await store.saveEvalReport({
        ...report, status: 'failed', cases,
        aggregate: aggregateWithSimulatedApprovals(cases), updatedAt: doneAt, settledAt: doneAt
      }).catch(() => undefined)
      this.deps.notifyChanged()
    } finally {
      this.activeEvalIds.delete(report.evalId)
    }
  }
}
