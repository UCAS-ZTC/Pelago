// 1-Click Model-Swap Replay Eval runner: replays 1-5 real historical runs in `dryRunSinks` sandbox & diffs quality/cost.
import { randomUUID } from 'node:crypto'
import type {
  PelagoPipelineEvalCaseDiff,
  PelagoPipelineEvalReport,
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
import type { PelagoPipelinesRemote } from './pelago-pipelines-ops'

export { aggregateEvalCases, computeTrajectoryMatchRate }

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
    const initialCases: PelagoPipelineEvalCaseDiff[] = baselines.map(({ run, steps }) =>
      buildInitialEvalCase(run, steps)
    )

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
            initiatedByBotId: isPureOwnerBaseline
              ? null
              : (base.run.initiatedByBotId ?? '__non_owner_baseline__'),
            pureOwnerBaselineReplay: isPureOwnerBaseline,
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
          cases[i] = buildSettledEvalCase(cases[i]!, baseMetrics, settled, candSteps, base)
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
