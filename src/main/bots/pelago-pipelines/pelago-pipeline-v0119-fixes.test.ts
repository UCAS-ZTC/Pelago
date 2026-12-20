// Regression tests for v0.1.19 SOP Pipeline engine, loop escalation, retry/timeout, dry-run eval, and composer fixes.
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  exportPelagoPipelineBlueprint,
  parsePelagoPipelineBlueprintJson
} from '../../../shared/ztc-bots/pelago-pipeline-blueprint-export'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { applyModelOverridesAcrossPipelines } from '../../../shared/ztc-bots/pelago-pipeline-model-apply'
import type { PelagoVerifiedArtifact } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  clearDryRunArtifacts,
  getDryRunArtifact,
  storeDryRunArtifact
} from './pelago-pipeline-dryrun-artifacts'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import {
  buildInitialEvalCase,
  buildSettledEvalCase,
  summarizeRunMetrics
} from './pelago-pipeline-eval-metrics'
import { compareSingleOutputRecord } from './pelago-pipeline-eval-similarity'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import { renderPipelineStepPrompt } from './pelago-pipeline-step-prompt'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const stores: PelagoPipelinesStore[] = []
const tempDirs: string[] = []

afterEach(() => {
  while (stores.length > 0) {
    stores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function openTestStore() {
  const raw = PelagoPipelinesStore.open(':memory:')
  stores.push(raw)
  return inProcessPelagoPipelines(() => raw)
}

function makeDef(
  pipelineId: string,
  steps: PelagoPipelineNode[],
  overrides?: Partial<PelagoPipelineDefinition>
): PelagoPipelineDefinition {
  const now = Date.now()
  return {
    pipelineId,
    name: `Pipeline ${pipelineId}`,
    description: null,
    ownerBotId: null,
    enabled: true,
    version: 1,
    defaultState: {},
    maxTotalCostUsd: 5,
    maxDurationMs: 60_000,
    maxConcurrentRuns: 4,
    cooldownMs: 0,
    rootNode: { id: 'root', kind: 'sequence', steps },
    schedule: null,
    createdAt: now,
    updatedAt: now,
    ...overrides
  }
}

describe('v0.1.19 SOP Pipeline Engine & Built-in Blueprint Fixes', () => {
  it('merges parallel branch outputs & nested stepsById into parent context across loop iterations', async () => {
    const store = openTestStore()
    const seenPrompts: string[] = []
    let qaCalls = 0
    const engine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (_ctx, node, _execId, evalRoot) => {
        if (node.id === 'qa-review') {
          qaCalls += 1
          return {
            executionMode: 'direct_http',
            botId: 'bot-qa',
            modelUsed: 'test-model',
            sessionId: null,
            delegationId: null,
            output: { ok: qaCalls >= 2, score: qaCalls >= 2 ? 95 : 60, summary: `QA pass ${qaCalls}` },
            artifactIds: [],
            verification: null,
            costUsd: 0.01
          }
        }
        if (node.id === 'inner-scout') {
          return {
            executionMode: 'direct_http',
            botId: 'bot-scout',
            modelUsed: 'test-model',
            sessionId: null,
            delegationId: null,
            output: { summary: 'Nested scout insight' },
            artifactIds: [],
            verification: null,
            costUsd: 0.01
          }
        }
        const prompt = renderPipelineStepPrompt(node.promptTemplate, evalRoot)
        seenPrompts.push(prompt)
        return {
          executionMode: 'direct_http',
          botId: 'bot-1',
          modelUsed: 'test-model',
          sessionId: null,
          delegationId: null,
          output: { summary: `Done ${node.id}` },
          artifactIds: [],
          verification: null,
          costUsd: 0.01
        }
      },
      evaluateGate: async (ctx, node, evalRoot) =>
        evaluatePipelineGate(
          {
            getArtifact: async () => null,
            getManyArtifactSummaries: async () => [],
            checkSourceFreshness: async () => []
          },
          {
            gate: node.gate,
            evalRoot,
            prevStepArtifactIds: ctx.lastArtifactIds,
            runArtifactIds: ctx.run.artifactIds,
            runId: ctx.run.runId
          }
        ),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    await store.upsertDefinition(
      makeDef('pipe-parallel-loop', [
        {
          id: 'fix-loop',
          kind: 'loop',
          title: 'Fix Loop',
          maxIterations: 3,
          onExhausted: 'fail',
          body: [
            {
              id: 'parallel-verify',
              kind: 'parallel',
              title: 'Parallel Review',
              joinPolicy: 'all',
              branches: [
                {
                  id: 'qa-review',
                  kind: 'agent_step',
                  title: 'QA Review',
                  botTarget: '$chief',
                  executionMode: 'direct_http',
                  promptTemplate: 'Review code'
                },
                {
                  id: 'branch-seq',
                  kind: 'sequence',
                  steps: [
                    {
                      id: 'inner-scout',
                      kind: 'agent_step',
                      title: 'Inner Scout',
                      botTarget: '$chief',
                      executionMode: 'direct_http',
                      promptTemplate: 'Gather context'
                    }
                  ]
                }
              ]
            },
            {
              id: 'quality-gate',
              kind: 'gate_step',
              title: 'Score >= 90',
              gate: {
                kind: 'json_path',
                condition: {
                  all: [
                    { path: 'steps.qa-review.ok', op: '=', value: true },
                    { path: 'steps.qa-review.score', op: '>=', value: 90 }
                  ]
                }
              },
              onFail: 'loop_continue'
            }
          ]
        },
        {
          id: 'final-summary',
          kind: 'agent_step',
          title: 'Final Summary',
          botTarget: '$chief',
          executionMode: 'direct_http',
          promptTemplate: 'QA={{steps.qa-review.summary}} | Inner={{steps.inner-scout.summary}}'
        }
      ])
    )

    const started = await engine.startRun({
      pipelineId: 'pipe-parallel-loop',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(started.runId)
    expect(settled?.status).toBe('completed')
    expect(qaCalls).toBe(2)
    expect(seenPrompts.at(-1)).toBe('QA=QA pass 2 | Inner=Nested scout insight')
  })

  it('passes fallback prior artifactIds into downstream direct_http summary sinks for attachEvidence/linkArtifact', async () => {
    const store = openTestStore()
    const capturedSinkArtifacts: string[][] = []
    const engine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (_ctx, node) => ({
        executionMode: 'direct_http',
        botId: 'bot-1',
        modelUsed: 'test-model',
        sessionId: null,
        delegationId: null,
        output: { summary: `out-${node.id}` },
        artifactIds: node.id === 'extract' ? ['art_verified_1'] : [],
        verification:
          node.id === 'extract'
            ? {
                totalClaims: 2,
                groundedCount: 2,
                exactCount: 2,
                fuzzyCount: 0,
                ungroundedCount: 0,
                groundingRate: 1,
                schemaValid: true,
                verdict: 'verified',
                ungroundedTexts: []
              }
            : null,
        costUsd: 0.01
      }),
      evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
      applySinks: async (_ctx, _node, _evalRoot, stepArtifactIds) => {
        capturedSinkArtifacts.push([...stepArtifactIds])
        return []
      },
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    await store.upsertDefinition(
      makeDef('pipe-evidence-fallback', [
        {
          id: 'extract',
          kind: 'agent_step',
          title: 'Extract',
          botTarget: '$chief',
          executionMode: 'direct_http',
          outputMode: 'verified_artifact',
          promptTemplate: 'Extract'
        },
        {
          id: 'publish',
          kind: 'agent_step',
          title: 'Publish Summary',
          botTarget: '$chief',
          executionMode: 'direct_http',
          promptTemplate: 'Summarize {{prev.summary}}',
          sinks: [
            {
              kind: 'upsert_card',
              cardId: 'card-brief',
              titleTemplate: 'Brief',
              markdownTemplate: '{{prev.summary}}',
              attachEvidence: true
            }
          ]
        }
      ])
    )

    const started = await engine.startRun({
      pipelineId: 'pipe-evidence-fallback',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(started.runId)
    expect(settled?.status).toBe('completed')
    expect(capturedSinkArtifacts).toEqual([['art_verified_1']])
  })

  it('notifies escalateBotTarget, supports Feedback & Retry extra pass, and accepts/advances on empty resume or approve', async () => {
    const store = openTestStore()
    const escalatedBots: string[] = []
    const createdProposals: string[] = []
    const workerFeedbacks: string[] = []
    let workerRuns = 0
    let passGate = false

    const engine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (_ctx, node, _execId, evalRoot) => {
        if (node.id === 'worker') {
          workerRuns += 1
          const prompt = renderPipelineStepPrompt(node.promptTemplate, evalRoot)
          workerFeedbacks.push(prompt)
          if (prompt.includes('Owner says include revenue')) {
            passGate = true
          }
        }
        return {
          executionMode: 'direct_http',
          botId: 'bot-1',
          modelUsed: 'test-model',
          sessionId: null,
          delegationId: null,
          output: { summary: `step-${node.id}-${workerRuns}`, ok: passGate },
          artifactIds: [],
          verification: null,
          costUsd: 0.01
        }
      },
      evaluateGate: async (_ctx, node) => ({
        gateKind: node.gate.kind,
        passed: passGate,
        reason: passGate ? 'Passed' : 'Score too low',
        evaluatedAt: Date.now()
      }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      createApprovalProposal: async ({ title }) => {
        createdProposals.push(title)
        return `prop_${createdProposals.length}`
      },
      notifyEscalationBot: async ({ botTarget, loopTitle }) => {
        escalatedBots.push(`${botTarget}:${loopTitle}`)
        return `Notified ${botTarget}`
      },
      notifyChanged: () => undefined
    })

    await store.upsertDefinition(
      makeDef('pipe-escalate', [
        {
          id: 'rev-loop',
          kind: 'loop',
          title: 'Review Loop',
          maxIterations: 1,
          onExhausted: 'escalate',
          escalateBotTarget: '$chief',
          injectFeedback: true,
          body: [
            {
              id: 'worker',
              kind: 'agent_step',
              title: 'Draft',
              botTarget: '$chief',
              executionMode: 'direct_http',
              promptTemplate: 'Draft quarterly report'
            },
            {
              id: 'check',
              kind: 'gate_step',
              title: 'Check',
              gate: { kind: 'json_path', condition: { path: 'prev.ok', op: '=', value: true } },
              onFail: 'loop_continue'
            }
          ]
        },
        {
          id: 'after-loop',
          kind: 'agent_step',
          title: 'After Loop',
          botTarget: '$chief',
          executionMode: 'direct_http',
          promptTemplate: 'Publish'
        }
      ])
    )

    const run1 = await engine.startRun({
      pipelineId: 'pipe-escalate',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const paused = await engine.waitForRun(run1.runId)
    expect(paused?.status).toBe('input-required')
    expect(paused?.pausedReason).toBe('gate_escalated')
    expect(escalatedBots).toEqual(['$chief:Review Loop'])
    expect(createdProposals.length).toBe(1)

    // Feedback & Retry grants an extra iteration and auto-injects owner's feedback!
    await engine.resumeRun(run1.runId, 'Owner says include revenue')
    const settledAfterRetry = await engine.waitForRun(run1.runId)
    expect(settledAfterRetry?.status).toBe('completed')
    expect(workerRuns).toBe(2)
    expect(workerFeedbacks[1]).toContain('[Previous Iteration Rework Feedback]')
    expect(workerFeedbacks[1]).toContain('Owner says include revenue')

    // Second run: Accept via decideGate('approved') advances past escalated loop without retrying worker!
    passGate = false
    workerRuns = 0
    const run2 = await engine.startRun({
      pipelineId: 'pipe-escalate',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const paused2 = await engine.waitForRun(run2.runId)
    expect(paused2?.pausedReason).toBe('gate_escalated')
    await engine.decideGate(run2.runId, 'approved', 'Accept as-is')
    const settled2 = await engine.waitForRun(run2.runId)
    expect(settled2?.status).toBe('completed')
    expect(workerRuns).toBe(1)
  })

  it('retries retryable agent_step once on transient error but never retries budget/abort/governance errors', async () => {
    const store = openTestStore()
    let transientAttempts = 0
    let budgetAttempts = 0
    const engine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (_ctx, node) => {
        if (node.id === 'flaky') {
          transientAttempts += 1
          if (transientAttempts === 1) {
            throw new Error('upstream 503 service unavailable')
          }
        }
        if (node.id === 'budget-fail') {
          budgetAttempts += 1
          throw new Error('Bot hit budget hard cap (daily limit).')
        }
        return {
          executionMode: 'direct_http',
          botId: 'bot-1',
          modelUsed: 'test-model',
          sessionId: null,
          delegationId: null,
          output: { summary: 'recovered' },
          artifactIds: [],
          verification: null,
          costUsd: 0.01
        }
      },
      evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    await store.upsertDefinition(
      makeDef('pipe-retry-ok', [
        {
          id: 'flaky',
          kind: 'agent_step',
          title: 'Flaky Step',
          botTarget: '$chief',
          executionMode: 'direct_http',
          promptTemplate: 'Try once',
          retryable: true
        }
      ])
    )
    const r1 = await engine.startRun({
      pipelineId: 'pipe-retry-ok',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const s1 = await engine.waitForRun(r1.runId)
    expect(s1?.status).toBe('completed')
    expect(transientAttempts).toBe(2)
    const steps1 = await store.listStepExecutions(r1.runId)
    expect(steps1[0]?.attempt).toBe(2)

    await store.upsertDefinition(
      makeDef('pipe-retry-budget', [
        {
          id: 'budget-fail',
          kind: 'agent_step',
          title: 'Budget Fail',
          botTarget: '$chief',
          executionMode: 'direct_http',
          promptTemplate: 'Try once',
          retryable: true
        }
      ])
    )
    const r2 = await engine.startRun({
      pipelineId: 'pipe-retry-budget',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const s2 = await engine.waitForRun(r2.runId)
    expect(s2?.status).toBe('failed')
    expect(budgetAttempts).toBe(1)
  })

  it('interpolates human_approval title and expires timed-out approval runs via timeoutMs', async () => {
    const store = openTestStore()
    let clock = 1_700_000_000_000
    const approvalTitles: string[] = []
    const scheduledTimeouts: number[] = []
    const engine = new PelagoPipelineEngine({
      store: () => store,
      now: () => clock,
      executeAgentStep: async () => ({
        executionMode: 'direct_http',
        botId: 'bot-1',
        modelUsed: 'test-model',
        sessionId: null,
        delegationId: null,
        output: { summary: 'ok' },
        artifactIds: [],
        verification: null,
        costUsd: 0
      }),
      evaluateGate: async (_ctx, node) => ({
        gateKind: node.gate.kind,
        passed: false,
        reason: 'Pending owner decision',
        evaluatedAt: clock
      }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      createApprovalProposal: async ({ title }) => {
        approvalTitles.push(title)
        return 'prop-timeout-1'
      },
      onApprovalTimeoutScheduled: (ts) => scheduledTimeouts.push(ts),
      notifyChanged: () => undefined
    })

    await store.upsertDefinition(
      makeDef('pipe-approval-timeout', [
        {
          id: 'approve-step',
          kind: 'gate_step',
          title: 'Approve Release',
          gate: {
            kind: 'human_approval',
            title: 'Approve {{input.release}} deployment',
            promptTemplate: 'Ready to ship {{input.release}}?',
            timeoutMs: 60_000
          },
          onFail: 'pause'
        }
      ])
    )

    const started = await engine.startRun({
      pipelineId: 'pipe-approval-timeout',
      input: { release: 'v0.1.19' },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const paused = await engine.waitForRun(started.runId)
    expect(paused?.status).toBe('input-required')
    expect(approvalTitles).toEqual(['Approve v0.1.19 deployment'])
    expect(paused?.cursor.pendingApprovalTimeoutAt).toBe(clock + 60_000)
    expect(scheduledTimeouts).toEqual([clock + 60_000])

    // The public history list is capped at 200. Newer pauses must not hide
    // the next deadline or keep an older approval pending forever.
    if (!paused) {
      throw new Error('Expected a pending approval')
    }
    for (let i = 1; i <= 200; i++) {
      await store.createRun({
        ...paused,
        runId: `newer-${i}`,
        createdAt: clock + i,
        cursor: { ...paused.cursor, pendingApprovalTimeoutAt: clock + 120_000 }
      })
    }
    expect(await engine.expireTimedOutApprovals()).toEqual({
      expiredCount: 0,
      nextTimeoutAt: clock + 60_000
    })
    clock += 65_000
    const check = await engine.expireTimedOutApprovals()
    expect(check.expiredCount).toBe(1)
    expect(check.nextTimeoutAt).toBe(clock + 55_000)
    expect((await engine.expireTimedOutApprovals()).expiredCount).toBe(0)
    const page = await store.listRunsPage({ limit: 100 })
    expect(page.runs).toHaveLength(100)
    expect(page.total).toBe(201)
    expect((await store.listRunsPage({ status: 'failed' })).total).toBe(1)
    const afterExpire = await store.getRun(started.runId)
    expect(afterExpire?.status).toBe('failed')
    expect(afterExpire?.errorMessage).toMatch(/timed out/i)
  })

  it('interpolates shell gate cwd templates, marks skipped shell gates as simulated, and scores eval similarity/apply honestly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-shell-cwd-'))
    tempDirs.push(dir)
    const subDir = join(dir, 'packages')
    mkdirSync(subDir, { recursive: true })

    const skippedRes = await evaluatePipelineGate(
      {
        getArtifact: async () => null,
        getManyArtifactSummaries: async () => [],
        checkSourceFreshness: async () => []
      },
      {
        gate: { kind: 'shell', command: 'echo ok', cwd: '{{input.sub}}' },
        evalRoot: { input: { sub: 'packages' } },
        prevStepArtifactIds: [],
        runArtifactIds: [],
        runId: 'run-sim',
        fallbackCwd: dir,
        allowedRoots: [dir],
        dryRunSkipShell: true
      }
    )
    expect(skippedRes.passed).toBe(false)
    expect(skippedRes.skipped).toBe(true)
    expect(skippedRes.simulated).toBe(true)

    const realShellRes = await evaluatePipelineGate(
      {
        getArtifact: async () => null,
        getManyArtifactSummaries: async () => [],
        checkSourceFreshness: async () => []
      },
      {
        gate: { kind: 'shell', command: 'node -e "process.stdout.write(process.cwd())"', cwd: '{{input.sub}}' },
        evalRoot: { input: { sub: 'packages' } },
        prevStepArtifactIds: [],
        runArtifactIds: [],
        runId: 'run-real',
        fallbackCwd: dir,
        allowedRoots: [dir],
        dryRunSkipShell: false
      }
    )
    expect(realShellRes.passed).toBe(true)
    expect(realShellRes.stdoutPreview?.toLowerCase()).toContain('packages')

    // Output similarity catches gibberish vs faithful output.
    const goodSim = compareSingleOutputRecord(
      { summary: 'Q3 revenue grew 18.5% to $2.4M ARR.', risk: 'low' },
      { summary: 'Q3 revenue grew 18.5% reaching $2.4M ARR.', risk: 'low' }
    )
    const gibberishSim = compareSingleOutputRecord(
      { summary: 'Q3 revenue grew 18.5% to $2.4M ARR.', risk: 'low' },
      { summary: 'asdf zxcv qwer bloop', risk: 'high' }
    )
    const pureGibberish = compareSingleOutputRecord(
      { summary: 'Q3 revenue grew 18.5% to $2.4M ARR.' },
      { summary: 'asdf zxcv qwer bloop' }
    )
    expect(goodSim).toBeGreaterThan(0.75)
    expect(gibberishSim).toBeLessThan(0.25)
    expect(pureGibberish).toBe(0)

    // Skipped shell gates are excluded from passedGates; simulated remote steps do not inflate costSavingsPct.
    const now = Date.now()
    const mkRun = (runId: string, cost: number, summary: string): PelagoPipelineRun => ({
      runId,
      pipelineId: 'p1',
      pipelineName: 'Eval Pipe',
      pipelineVersion: 1,
      status: 'completed',
      pausedReason: null,
      pauseRequested: false,
      triggerKind: 'eval_replay',
      provenance: 'owner',
      actsForOwner: true,
      initiatedByBotId: null,
      parentRunId: null,
      pipelineDepth: 0,
      correlationId: 'corr',
      worktreeId: null,
      dryRunSinks: true,
      modelOverrides: [],
      input: {},
      state: {},
      cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 2 },
      output: { summary },
      errorMessage: null,
      totalCostUsd: cost,
      artifactIds: [],
      startedAt: now,
      updatedAt: now + 100,
      settledAt: now + 100,
      createdAt: now
    })
    const mkStep = (overrides: Partial<PelagoPipelineStepExecution>): PelagoPipelineStepExecution => ({
      stepExecId: 'se_1',
      runId: 'r1',
      nodeId: 'n1',
      nodeKind: 'agent_step',
      nodeTitle: 'Step',
      iteration: 1,
      attempt: 1,
      status: 'completed',
      botId: 'b1',
      executionMode: 'direct_http',
      modelUsed: 'm1',
      sessionId: null,
      delegationId: null,
      input: null,
      output: null,
      artifactIds: [],
      verification: null,
      gateResult: null,
      feedback: null,
      errorMessage: null,
      costUsd: 0,
      startedAt: now,
      finishedAt: now + 10,
      updatedAt: now + 10,
      ...overrides
    })

    const baseRun = mkRun('base-1', 1.1, 'Revenue is $2.4M')
    const baseSteps = [
      mkStep({ nodeId: 'a1', costUsd: 0.1, output: { summary: 'Revenue is $2.4M' } }),
      mkStep({ nodeId: 'rem1', nodeKind: 'remote_agent_step', costUsd: 1, output: { summary: 'Remote ok' } }),
      mkStep({ nodeId: 'g1', nodeKind: 'gate_step', gateResult: { gateKind: 'shell', passed: true, reason: 'ok', evaluatedAt: now } })
    ]
    const candRun = mkRun('cand-1', 0.1, 'asdf nonsense')
    const candSteps = [
      mkStep({ runId: 'cand-1', nodeId: 'a1', costUsd: 0.1, output: { summary: 'asdf nonsense' } }),
      mkStep({ runId: 'cand-1', nodeId: 'rem1', nodeKind: 'remote_agent_step', costUsd: 0, output: { dryRun: true, simulated: true } }),
      mkStep({ runId: 'cand-1', nodeId: 'g1', nodeKind: 'gate_step', gateResult: { gateKind: 'shell', passed: false, simulated: true, skipped: true, reason: 'skipped', evaluatedAt: now } })
    ]
    const diff = buildSettledEvalCase(
      buildInitialEvalCase(baseRun, baseSteps),
      summarizeRunMetrics(baseRun, baseSteps),
      candRun,
      candSteps,
      { run: baseRun, steps: baseSteps }
    )
    expect(diff.candidateGatesPassed).toBe(0)
    expect(diff.candidateGatesTotal).toBe(0)
    expect(diff.skippedShellGates).toBe(1)
    expect(diff.simulatedRemoteSteps).toBe(1)
    expect(diff.costSavingsPct).toBe(0)
    expect(diff.outputSimilarityScore).toBe(0)

    // Subpipeline Apply updates both root and referenced child subpipeline definitions.
    const childPipe = makeDef('child-p', [
      { id: 'c1', kind: 'agent_step', title: 'Child Step', botTarget: 'b1', promptTemplate: 'Hi' }
    ])
    const rootPipe = makeDef('root-p', [
      { id: 'r1', kind: 'agent_step', title: 'Root Step', botTarget: 'b1', promptTemplate: 'Hi' },
      { id: 'sub1', kind: 'subpipeline', title: 'Run Child', pipelineId: 'child-p' }
    ])
    const applied = applyModelOverridesAcrossPipelines('root-p', [rootPipe, childPipe], [
      { targetKind: 'all', tier: 'economy', modelSpec: 'deepseek/deepseek-chat' }
    ])
    expect(applied.totalUpdatedSteps).toBe(2)
    expect(applied.rootPlan?.pipeline.pipelineId).toBe('root-p')
    expect(applied.childPlans.map((c) => c.pipeline.pipelineId)).toEqual(['child-p'])

    // Dry-run artifact cache isolates artifacts in memory and clears cleanly.
    const dummyArt = { artifactId: 'art_dry_1', title: 'Dry', sources: [], parts: [], spans: [] } as unknown as PelagoVerifiedArtifact
    storeDryRunArtifact('run-dry-1', dummyArt)
    expect(getDryRunArtifact('run-dry-1', 'art_dry_1')?.artifactId).toBe('art_dry_1')
    clearDryRunArtifacts('run-dry-1')
    expect(getDryRunArtifact('run-dry-1', 'art_dry_1')).toBeNull()

    // Blueprint import flags write_file sinks explicitly.
    const writePipe = makeDef('pipe-write', [
      {
        id: 'w1',
        kind: 'agent_step',
        title: 'Write Report',
        botTarget: '$chief',
        promptTemplate: 'Draft',
        sinks: [{ kind: 'write_file', pathTemplate: 'reports/out.md', contentTemplate: '{{prev.summary}}' }]
      }
    ])
    const exported = exportPelagoPipelineBlueprint(writePipe)
    const parsed = parsePelagoPipelineBlueprintJson(exported.json)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.hasWriteFileSink).toBe(true)
    }
    vi.restoreAllMocks()
  })
})
