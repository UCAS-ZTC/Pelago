// R1-06 + R1-31 tests:
// - Stale `'working'` eval report recovery (`failStaleEvalReports` & `PelagoPipelinesHost.recoverStaleEvalReports`)
// - `PelagoPipelineEvalRunner.dispose()` mid-case cancellation (zero remaining cases started, zero unhandled rejections)
// - `PelagoPipelineScheduler` timer `.unref()` hygiene
// - `extract-audit-alert` 4-step approval-gated SOP eval replay (`simulateHumanApprovals`, 0 proposals, 0 real sinks, grounding gate & baseline rejection preserved, live run still pauses)
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineEvalReport,
  PelagoPipelineEvalSimulatedApprovalMetrics,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { PelagoPipelineEvalRunner } from './pelago-pipeline-eval-runner'
import { PelagoPipelineScheduler } from './pelago-pipeline-scheduler'
import { PelagoPipelinesHost } from './pelago-pipelines-host'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const stores: PelagoPipelinesStore[] = []
const tempDirs: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const store of stores.splice(0)) {
    store.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeExtractAuditAlertDefinition(now: number): PelagoPipelineDefinition {
  return {
    pipelineId: 'extract-audit-alert',
    name: 'Extract Audit Alert SOP',
    description: '4-step approval-gated pipeline',
    ownerBotId: null,
    enabled: true,
    version: 1,
    defaultState: {},
    maxTotalCostUsd: 5,
    maxDurationMs: null,
    maxConcurrentRuns: 4,
    cooldownMs: 0,
    schedule: null,
    createdAt: now,
    updatedAt: now,
    rootNode: {
      kind: 'sequence',
      id: 'root',
      steps: [
        {
          kind: 'agent_step',
          id: 'extract',
          title: 'Extract Claims',
          botTarget: 'bot-analyst',
          promptTemplate: 'Extract financial claims'
        },
        {
          kind: 'gate_step',
          id: 'verify_grounding',
          title: 'Verify Grounding',
          onFail: 'fail',
          gate: {
            kind: 'grounding',
            artifactSource: 'prev_step',
            minGroundingRate: 0.9,
            requireSchemaValid: true,
            requireFreshSources: false
          }
        },
        {
          kind: 'gate_step',
          id: 'approve_alert',
          title: 'Approve Founder Alert',
          onFail: 'pause',
          gate: {
            kind: 'human_approval',
            title: 'Approve alert dispatch',
            timeoutMs: 60_000
          }
        },
        {
          kind: 'agent_step',
          id: 'publish_alert',
          title: 'Publish Alert',
          botTarget: 'bot-notifier',
          promptTemplate: 'Publish alert summary',
          sinks: [
            {
              kind: 'upsert_card',
              cardId: 'alert-1',
              titleTemplate: 'Alert',
              markdownTemplate: 'Body'
            }
          ]
        }
      ]
    }
  }
}

function seedBaselineRun(
  db: PelagoPipelinesStore,
  runId: string,
  approvalDecision: 'approved' | 'rejected',
  now: number
): PelagoPipelineRun {
  const run: PelagoPipelineRun = {
    runId,
    pipelineId: 'extract-audit-alert',
    pipelineVersion: 1,
    pipelineName: 'Extract Audit Alert SOP',
    status: approvalDecision === 'approved' ? 'completed' : 'failed',
    triggerKind: 'owner',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: null,
    worktreeId: null,
    correlationId: `corr-${runId}`,
    parentRunId: null,
    pipelineDepth: 0,
    input: { source: 'q4.md' },
    state: {},
    cursor: {
      completedNodeIds:
        approvalDecision === 'approved'
          ? ['extract', 'verify_grounding', 'approve_alert', 'publish_alert', 'root']
          : ['extract', 'verify_grounding'],
      loopIterations: {},
      totalStepExecutions: 3
    },
    pausedReason: null,
    pauseRequested: false,
    artifactIds: ['art-base-1'],
    output: null,
    totalCostUsd: 0.12,
    dryRunSinks: false,
    modelOverrides: [],
    errorMessage: approvalDecision === 'rejected' ? 'Rejected by founder' : null,
    createdAt: now - 10_000,
    startedAt: now - 10_000,
    updatedAt: now - 5_000,
    settledAt: now - 5_000
  }
  db.createRun(run)
  db.saveStepExecution({
    stepExecId: `${runId}-s1`,
    runId,
    nodeId: 'extract',
    nodeTitle: 'Extract Claims',
    nodeKind: 'agent_step',
    iteration: 0,
    attempt: 1,
    status: 'completed',
    executionMode: 'direct_http',
    botId: 'bot-analyst',
    modelUsed: 'frontier-model',
    delegationId: null,
    sessionId: 'base-s1',
    input: null,
    renderedPrompt: null,
    output: { ok: true },
    artifactIds: ['art-base-1'],
    verification: null,
    gateResult: null,
    feedback: null,
    errorMessage: null,
    costUsd: 0.08,
    usage: null,
    startedAt: now - 10_000,
    finishedAt: now - 8_000,
    updatedAt: now - 8_000
  })
  db.saveStepExecution({
    stepExecId: `${runId}-s2`,
    runId,
    nodeId: 'verify_grounding',
    nodeTitle: 'Verify Grounding',
    nodeKind: 'gate_step',
    iteration: 0,
    attempt: 1,
    status: 'completed',
    executionMode: 'gate',
    botId: null,
    modelUsed: null,
    delegationId: null,
    sessionId: null,
    input: null,
    renderedPrompt: null,
    output: null,
    artifactIds: [],
    verification: null,
    gateResult: {
      gateKind: 'grounding',
      passed: true,
      reason: 'Grounded 100%',
      reasonCode: 'grounding_passed',
      evaluatedAt: now - 7_500
    },
    feedback: null,
    errorMessage: null,
    costUsd: 0,
    usage: null,
    startedAt: now - 7_600,
    finishedAt: now - 7_500,
    updatedAt: now - 7_500
  })
  db.saveStepExecution({
    stepExecId: `${runId}-s3`,
    runId,
    nodeId: 'approve_alert',
    nodeTitle: 'Approve Founder Alert',
    nodeKind: 'gate_step',
    iteration: 0,
    attempt: 1,
    status: approvalDecision === 'approved' ? 'completed' : 'failed',
    executionMode: 'gate',
    botId: null,
    modelUsed: null,
    delegationId: null,
    sessionId: null,
    input: null,
    renderedPrompt: null,
    output: null,
    artifactIds: [],
    verification: null,
    gateResult: {
      gateKind: 'human_approval',
      passed: approvalDecision === 'approved',
      decision: approvalDecision,
      reason: approvalDecision === 'approved' ? 'Approved' : 'Rejected',
      reasonCode: approvalDecision === 'approved' ? 'human_approved' : 'human_rejected',
      evaluatedAt: now - 6_000
    },
    feedback: null,
    errorMessage: null,
    costUsd: 0,
    usage: null,
    startedAt: now - 7_000,
    finishedAt: now - 6_000,
    updatedAt: now - 6_000
  })
  return run
}

describe('PelagoPipelineEvalRunner & Host recovery (R1-06 & R1-31)', () => {
  it('[R1-31] replays 4-step extract-audit-alert with simulated human approval (0 proposals, 0 real sinks), enforces grounding & baseline rejections, and keeps live runs pausing', async () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const remote = inProcessPelagoPipelines(() => db)
    const clock = Date.now()
    db.upsertDefinition(makeExtractAuditAlertDefinition(clock))
    seedBaselineRun(db, 'base-approved', 'approved', clock)
    seedBaselineRun(db, 'base-rejected', 'rejected', clock)

    let nextGroundingRate = 1
    const createProposalSpy = vi.fn(async () => 'prop-real-1')
    const sinkDryRunFlags: boolean[] = []
    const applySinksSpy = vi.fn(async (ctx) => {
      sinkDryRunFlags.push(ctx.run.dryRunSinks)
      return [ctx.run.dryRunSinks ? 'dry-run' : 'live-write']
    })
    const publishExecuted = vi.fn()

    const engine = new PelagoPipelineEngine({
      store: () => remote,
      now: () => clock,
      executeAgentStep: async (_ctx, node) => {
        if (node.id === 'publish_alert') {
          publishExecuted()
        }
        const artId = `art-${node.id}-${nextGroundingRate}`
        return {
          executionMode: 'direct_http',
          botId: node.botTarget,
          sessionId: null,
          delegationId: null,
          output: { step: node.id },
          artifactIds: node.id === 'extract' ? [artId] : [],
          costUsd: 0.03,
          modelUsed: 'economy-model',
          verification:
            node.id === 'extract'
              ? {
                  verdict: nextGroundingRate >= 0.9 ? 'verified' : 'ungrounded',
                  groundingRate: nextGroundingRate,
                  totalClaims: 2,
                  groundedCount: nextGroundingRate >= 0.9 ? 2 : 0,
                  exactCount: nextGroundingRate >= 0.9 ? 2 : 0,
                  fuzzyCount: 0,
                  ungroundedCount: nextGroundingRate >= 0.9 ? 0 : 2,
                  ungroundedTexts: nextGroundingRate >= 0.9 ? [] : ['ungrounded claim 1'],
                  schemaValid: true
                }
              : null
        }
      },
      evaluateGate: async (nodeCtx, gateNode, evalRoot) =>
        evaluatePipelineGate(
          {
            getArtifact: async () => null,
            getManyArtifactSummaries: async (ids): Promise<PelagoVerifiedArtifactSummary[]> =>
              ids.map((artifactId) => ({
                artifactId,
                schemaVersion: 1,
                title: 'Candidate Artifact',
                description: null,
                producerKind: 'pipeline_step',
                producerBotId: 'bot-analyst',
                sessionId: null,
                taskId: null,
                contextId: nodeCtx.run.runId,
                worktreeId: null,
                sourceLabels: ['q4.md'],
                spanCount: 2,
                verification: {
                  verdict: nextGroundingRate >= 0.9 ? 'verified' : 'ungrounded',
                  groundingRate: nextGroundingRate,
                  totalClaims: 2,
                  groundedCount: nextGroundingRate >= 0.9 ? 2 : 0,
                  exactCount: nextGroundingRate >= 0.9 ? 2 : 0,
                  fuzzyCount: 0,
                  ungroundedCount: nextGroundingRate >= 0.9 ? 0 : 2,
                  ungroundedTexts: nextGroundingRate >= 0.9 ? [] : ['ungrounded claim 1'],
                  schemaValid: true
                },
                modelUsed: null,
                createdAt: clock,
                updatedAt: clock,
                expiresAt: null
              })),
            checkSourceFreshness: async () => [],
            now: () => clock
          },
          {
            gate: gateNode.gate,
            evalRoot,
            prevStepArtifactIds: nodeCtx.lastArtifactIds,
            runArtifactIds: nodeCtx.run.artifactIds,
            runId: nodeCtx.run.runId,
            dryRunSinks: nodeCtx.run.dryRunSinks
          }
        ),
      applySinks: applySinksSpy,
      emitEvent: async () => undefined,
      notifyChanged: () => {},
      createApprovalProposal: createProposalSpy,
      settleApprovalProposal: async () => {}
    })

    const runner = new PelagoPipelineEvalRunner({
      store: () => remote,
      engine,
      notifyChanged: () => {},
      now: () => clock
    })

    // 1. Positive case: approved baseline replays all 4 steps cleanly with simulated approval, 0 proposals, dryRun sinks only.
    const started = await runner.startComparison({
      pipelineId: 'extract-audit-alert',
      baselineRunIds: ['base-approved'],
      overrides: [{ targetKind: 'step', targetId: 'extract', tier: 'economy' }],
      actsForOwner: true
    })
    await vi.waitFor(() => {
      const saved = db.getEvalReport(started.evalId)
      expect(saved?.status).toBe('completed')
    })
    const completedReport = db.getEvalReport(started.evalId)!
    const completedCase = completedReport.cases[0] as
      | (typeof completedReport.cases[number] & PelagoPipelineEvalSimulatedApprovalMetrics)
      | undefined
    const completedAgg = completedReport.aggregate as typeof completedReport.aggregate &
      PelagoPipelineEvalSimulatedApprovalMetrics
    expect(completedCase?.candidateStatus).toBe('completed')
    expect(completedCase?.simulatedHumanApprovalCount).toBe(1)
    expect(completedCase?.skippedShellGates).toBe(0)
    expect(completedAgg.simulatedHumanApprovalsTotal).toBe(1)
    expect(createProposalSpy).not.toHaveBeenCalled()
    expect(publishExecuted).toHaveBeenCalledTimes(1)
    expect(sinkDryRunFlags).toEqual([true])

    // 2. Negative case A: ungrounded candidate output MUST still fail at verify_grounding gate.
    nextGroundingRate = 0.1
    const ungroundedEval = await runner.startComparison({
      pipelineId: 'extract-audit-alert',
      baselineRunIds: ['base-approved'],
      overrides: [{ targetKind: 'step', targetId: 'extract', tier: 'economy' }],
      actsForOwner: true
    })
    await vi.waitFor(() => {
      const saved = db.getEvalReport(ungroundedEval.evalId)
      expect(saved?.status).toBe('failed')
    })
    expect(db.getEvalReport(ungroundedEval.evalId)?.cases[0]?.candidateStatus).toBe('failed')
    expect(publishExecuted).toHaveBeenCalledTimes(1) // did NOT reach publish_alert

    // 3. Negative case B: baseline rejected human approval MUST simulate rejection and fail without publishing.
    nextGroundingRate = 1
    const rejectedEval = await runner.startComparison({
      pipelineId: 'extract-audit-alert',
      baselineRunIds: ['base-rejected'],
      overrides: [{ targetKind: 'step', targetId: 'extract', tier: 'economy' }],
      actsForOwner: true
    })
    await vi.waitFor(() => {
      const saved = db.getEvalReport(rejectedEval.evalId)
      expect(saved?.status).toBe('failed')
    })
    const rejectedReport = db.getEvalReport(rejectedEval.evalId)!
    const rejectedCase = rejectedReport.cases[0] as
      | (typeof rejectedReport.cases[number] & PelagoPipelineEvalSimulatedApprovalMetrics)
      | undefined
    expect(rejectedCase?.candidateStatus).toBe('failed')
    expect(rejectedCase?.simulatedHumanApprovalCount).toBe(1)
    expect(publishExecuted).toHaveBeenCalledTimes(1)
    expect(createProposalSpy).not.toHaveBeenCalled()

    // 4. Negative case C: Live non-eval run MUST STILL pause for human approval and create a real proposal!
    const live = await engine.startRun({
      pipelineId: 'extract-audit-alert',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const liveSettled = await engine.waitForRun(live.runId)
    expect(liveSettled?.status).toBe('input-required')
    expect(liveSettled?.pausedReason).toBe('human_approval')
    expect(createProposalSpy).toHaveBeenCalledTimes(1)

    runner.dispose()
    engine.dispose()
  })

  it('[R1-06] cancels active candidate run on evalRunner.dispose(), never starts remaining cases, and recovers stale working eval reports on startup', async () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const remote = inProcessPelagoPipelines(() => db)
    const clock = Date.now()
    db.upsertDefinition(makeExtractAuditAlertDefinition(clock))
    seedBaselineRun(db, 'base-1', 'approved', clock)
    seedBaselineRun(db, 'base-2', 'approved', clock)
    seedBaselineRun(db, 'base-3', 'approved', clock)

    let startedCaseCount = 0
    let case1Entered!: () => void
    const case1Ready = new Promise<void>((resolve) => {
      case1Entered = resolve
    })

    const engine = new PelagoPipelineEngine({
      store: () => remote,
      now: () => clock,
      executeAgentStep: async (ctx) => {
        startedCaseCount += 1
        case1Entered()
        return await new Promise((_, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('Aborted by dispose')), {
            once: true
          })
        })
      },
      evaluateGate: async () => {
        throw new Error('Unexpected gate')
      },
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => {},
      createApprovalProposal: async () => 'prop',
      settleApprovalProposal: async () => {}
    })

    const runner = new PelagoPipelineEvalRunner({
      store: () => remote,
      engine,
      notifyChanged: () => {},
      now: () => clock
    })

    const report = await runner.startComparison({
      pipelineId: 'extract-audit-alert',
      baselineRunIds: ['base-1', 'base-2', 'base-3'],
      overrides: [{ targetKind: 'step', targetId: 'extract', tier: 'economy' }],
      actsForOwner: true
    })

    await case1Ready
    // Dispose mid-Case-1: must abort Case 1 and NEVER launch Cases 2 or 3.
    runner.dispose()
    await vi.waitFor(() => {
      const candRunId = db.getEvalReport(report.evalId)?.cases[0]?.candidateRunId
      expect(candRunId).toBeTruthy()
      const candRun = candRunId ? db.getRun(candRunId) : null
      expect(candRun?.status).toBe('canceled')
    })
    expect(startedCaseCount).toBe(1)

    // Startup recovery on store directly: stale `'working'` eval reports transition to `'failed'`.
    const recoveredCount = db.failStaleEvalReports(clock + 9_000, 'Host restarted during eval.')
    expect(recoveredCount).toBe(1)
    const recoveredReport = db.getEvalReport(report.evalId)!
    expect(recoveredReport.status).toBe('failed')
    expect(recoveredReport.settledAt).toBe(clock + 9_000)

    // Verify PelagoPipelinesHost.recoverStaleEvalReports() also recovers stale reports cleanly.
    const dir = mkdtempSync(join(tmpdir(), 'pelago-eval-host-rec-'))
    tempDirs.push(dir)
    const fileDb = PelagoPipelinesStore.open(join(dir, 'pipelines.sqlite'))
    stores.push(fileDb)
    const staleReport: PelagoPipelineEvalReport = {
      ...recoveredReport,
      evalId: 'peval_stale_host_1',
      status: 'working',
      settledAt: null,
      cases: recoveredReport.cases.map((c) => ({ ...c, candidateStatus: 'working' }))
    }
    fileDb.saveEvalReport(staleReport)
    const host = new PelagoPipelinesHost({
      db: { pipelines: () => inProcessPelagoPipelines(() => fileDb) },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime stub for host stale-eval recovery test.
      runtime: () => ({ bots: { list: () => [] } }) as never,
      notify: vi.fn()
    })
    try {
      // Touch store() so hasActiveStore() sees it without needing app profile dir.
      host.store()
      const hostRecovered = await host.recoverStaleEvalReports(clock + 12_000)
      expect(hostRecovered).toBe(1)
      const afterHost = fileDb.getEvalReport('peval_stale_host_1')!
      expect(afterHost.status).toBe('failed')
      expect(afterHost.settledAt).toBe(clock + 12_000)
      expect(afterHost.cases.every((c) => c.candidateStatus === 'failed')).toBe(true)
    } finally {
      host.dispose()
      engine.dispose()
    }
  })

  it('[R1-06] calls unref() on PelagoPipelineScheduler wake timer so headless orcad exits cleanly', async () => {
    const unrefSpy = vi.fn()
    const origSetTimeout = globalThis.setTimeout
    const setTimeoutSpy = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((cb: (...args: unknown[]) => void, ms?: number) => {
        const handle = origSetTimeout(cb, ms)
        handle.unref = () => {
          unrefSpy()
          return handle
        }
        return handle
      }) as typeof setTimeout)

    const now = 1_750_000_000_000
    const scheduler = new PelagoPipelineScheduler({
      now: () => now,
      listEnabledDefinitions: async () => [
        {
          ...makeExtractAuditAlertDefinition(now),
          schedule: { enabled: true, cron: '0 9 * * *', timezone: 'UTC' }
        }
      ],
      countActiveRuns: async () => 0,
      startScheduledRun: async () => undefined
    })
    try {
      await scheduler.sync()
      expect(scheduler.hasActiveTimer).toBe(true)
      expect(unrefSpy).toHaveBeenCalled()
    } finally {
      scheduler.dispose()
      setTimeoutSpy.mockRestore()
    }
  })
})
