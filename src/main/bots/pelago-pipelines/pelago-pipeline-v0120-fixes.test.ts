// Regression tests for Pelago v0.1.20 SOP Pipeline fixes: P0-7, P0-8, P1-28, P1-30, P2-50.
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeLatestPipelineCronRunInWindow,
  computeNextPipelineCronRun
} from '../../../shared/ztc-bots/pelago-pipeline-cron'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { applyModelOverridesAcrossPipelines } from '../../../shared/ztc-bots/pelago-pipeline-model-apply'
import {
  buildPreferredTierOrder,
  resolveExtractionModelSelection
} from '../../pelago-grounding/pelago-grounded-model-selection'
import { PelagoPipelineEngine, type PelagoPipelineEngineDeps } from './pelago-pipeline-engine'
import { compareSingleOutputRecord } from './pelago-pipeline-eval-similarity'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import { PelagoPipelineScheduler } from './pelago-pipeline-scheduler'
import { resolveDelegationSessionRoute } from './pelago-pipeline-session-routing'
import { renderPipelineStepPrompt } from './pelago-pipeline-step-prompt'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const stores: PelagoPipelinesStore[] = []

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  while (stores.length > 0) {
    stores.pop()?.dispose()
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

function makeCommonEngineDeps(): Pick<
  PelagoPipelineEngineDeps,
  'evaluateGate' | 'applySinks' | 'emitEvent' | 'notifyChanged'
> {
  return {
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
  }
}

describe('Pelago v0.1.20 SOP Pipelines Regression Suite', () => {
  it('[P0-7] preserves upstream {{prev.*}} snapshot inside parallel branches without leaking into skipped branches', async () => {
    const store = openTestStore()
    const capturedPrompts = new Map<string, string>()

    const engine = new PelagoPipelineEngine({
      store: () => store,
      ...makeCommonEngineDeps(),
      executeAgentStep: async (_ctx, node, _execId, evalRoot) => {
        const rendered = renderPipelineStepPrompt(node.promptTemplate, evalRoot)
        capturedPrompts.set(node.id, rendered)
        return {
          executionMode: 'direct_http',
          botId: `bot-${node.id}`,
          modelUsed: 'test-model',
          sessionId: null,
          delegationId: null,
          output: { summary: `out:${node.id}` },
          artifactIds: node.id === 'prep' ? ['art_prep_1'] : [],
          verification: null,
          costUsd: 0.01
        }
      }
    })

    const def = makeDef('pipe-code-review-loop', [
      {
        id: 'prep',
        kind: 'agent_step',
        title: 'Prepare Diff',
        botTarget: '$chief',
        promptTemplate: 'Prepare PR diff'
      },
      {
        id: 'par',
        kind: 'parallel',
        title: 'Parallel Reviewers',
        joinPolicy: 'all',
        branches: [
          {
            id: 'rev-a',
            kind: 'agent_step',
            title: 'Security Reviewer',
            botTarget: '$chief',
            promptTemplate: 'Security audit: {{prev.summary}}'
          },
          {
            id: 'rev-b',
            kind: 'agent_step',
            title: 'Perf Reviewer',
            botTarget: '$chief',
            promptTemplate: 'Perf audit: {{prev.summary}}'
          },
          {
            id: 'skipped-branch',
            kind: 'branch',
            title: 'Conditional Skipped Branch',
            when: { path: 'input.runOptional', op: '=', value: true },
            thenSteps: [
              {
                id: 'never-runs',
                kind: 'agent_step',
                title: 'Never Runs',
                botTarget: '$chief',
                promptTemplate: 'Should not run: {{prev.summary}}'
              }
            ]
          }
        ]
      }
    ])
    await store.upsertDefinition(def)

    const started = await engine.startRun({
      pipelineId: def.pipelineId,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true,
      input: { runOptional: false }
    })
    const finalRun = await engine.waitForRun(started.runId)

    expect(finalRun?.status).toBe('completed')
    expect(capturedPrompts.get('rev-a')).toBe('Security audit: out:prep')
    expect(capturedPrompts.get('rev-b')).toBe('Perf audit: out:prep')
    expect(capturedPrompts.has('never-runs')).toBe(false)

    // Conditional empty branch must NOT copy upstream prep output/artifact into its parallel slot.
    const steps = await store.listStepExecutions(started.runId)
    const parStep = steps.find((s) => s.nodeId === 'par')
    expect(parStep?.nodeKind).toBe('parallel')
    expect(parStep?.artifactIds).not.toContain('art_prep_1')
    const branches = (parStep?.output?.branches ?? {}) as Record<string, unknown>
    expect(branches['rev-a']).toEqual({ summary: 'out:rev-a' })
    expect(branches['rev-b']).toEqual({ summary: 'out:rev-b' })
    expect(branches['skipped-branch']).toEqual({ matched: false, branch: 'else' })
  })

  it('[P0-8] respects requested tier priority in grounded extraction & routes effectiveTier/modelSpec for delegation', async () => {
    expect(buildPreferredTierOrder('frontier', ['economy', 'balanced', 'frontier'])).toEqual([
      'frontier',
      'balanced',
      'economy'
    ])
    expect(buildPreferredTierOrder('balanced', ['economy', 'balanced', 'frontier'])).toEqual([
      'balanced',
      'economy'
    ])
    expect(buildPreferredTierOrder('economy', ['economy', 'balanced', 'frontier'])).toEqual([
      'economy'
    ])
    expect(buildPreferredTierOrder('frontier', ['economy', 'balanced'])).toEqual([
      'balanced',
      'economy'
    ])

    const fakeSvc = {
      store: {
        listProviders: async () => ({
          providers: [
            {
              id: 'openai',
              enabled: true,
              authHeaderMode: 'bearer',
              keys: [{ id: 'k1', enabled: true }],
              models: [
                { id: 'gpt-4o-mini', enabled: true, tier: 'economy' },
                { id: 'gpt-4.1', enabled: true, tier: 'balanced' },
                { id: 'o3-pro', enabled: true, tier: 'frontier' }
              ]
            }
          ]
        })
      }
    } as never

    const frontierHit = await resolveExtractionModelSelection(
      fakeSvc,
      undefined,
      ['economy', 'balanced', 'frontier'],
      'frontier'
    )
    expect(frontierHit.tier).toBe('frontier')
    expect(frontierHit.selection.modelId).toBe('o3-pro')

    const balancedHit = await resolveExtractionModelSelection(
      fakeSvc,
      undefined,
      ['economy', 'balanced', 'frontier'],
      'balanced'
    )
    expect(balancedHit.tier).toBe('balanced')
    expect(balancedHit.selection.modelId).toBe('gpt-4.1')

    // Manual Artifacts UI passes `tier:frontier` through modelSpec -> picks frontier model cleanly.
    const manualTierSpecHit = await resolveExtractionModelSelection(
      fakeSvc,
      'tier:frontier',
      ['economy', 'balanced', 'frontier']
    )
    expect(manualTierSpecHit.tier).toBe('frontier')
    expect(manualTierSpecHit.selection.modelId).toBe('o3-pro')

    // Delegation session routing applies explicit native modelSpec and strips stale bot.modelFabric.
    const baseBot = {
      id: 'bot-dev',
      name: 'Dev Bot',
      agent: 'claude',
      modelFabric: { providerId: 'old-provider', modelId: 'old-model' },
      launch: { model: 'old-cli-model' }
    } as never
    const routedNative = await resolveDelegationSessionRoute({
      runtime: {} as never,
      bot: baseBot,
      node: {
        id: 'step-route',
        kind: 'agent_step',
        title: 'Route Test',
        botTarget: 'bot-dev',
        promptTemplate: 'Run'
      },
      policyCeiling: 'frontier',
      effectiveTier: 'frontier',
      effectiveModelSpec: 'claude-opus-4-6',
      hasInteractiveOwnerAuthority: true
    })
    expect(routedNative.modelUsed).toBe('claude-opus-4-6')
    expect(routedNative.modelFabric).toBeNull()
    expect(routedNative.bot.modelFabric).toBeUndefined()
    expect(routedNative.bot.launch?.model).toBe('claude-opus-4-6')
  })

  it('[P1-28a/c] persists parallel/branch outputs for resume and clears escalatedLoopNodeId on rejection & terminal resume', async () => {
    const store = openTestStore()
    let loopAttempt = 0
    let resumeProbePrompt = ''

    const engine = new PelagoPipelineEngine({
      store: () => store,
      ...makeCommonEngineDeps(),
      executeAgentStep: async (_ctx, node, _execId, evalRoot) => {
        if (node.id === 'after-gate') {
          resumeProbePrompt = renderPipelineStepPrompt(node.promptTemplate, evalRoot)
        }
        if (node.id === 'maker') {
          loopAttempt += 1
          return {
            executionMode: 'direct_http',
            botId: 'bot-maker',
            modelUsed: 'test-model',
            sessionId: null,
            delegationId: null,
            output: { ok: loopAttempt >= 3, summary: `draft-${loopAttempt}` },
            artifactIds: [],
            verification: null,
            costUsd: 0.01
          }
        }
        return {
          executionMode: 'direct_http',
          botId: 'bot-1',
          modelUsed: 'test-model',
          sessionId: null,
          delegationId: null,
          output: { summary: `val:${node.id}` },
          artifactIds: [],
          verification: null,
          costUsd: 0.01
        }
      }
    })

    // Part (a): parallel + branch outputs persisted & restored after pause/resume.
    const containerDef = makeDef('pipe-container-resume', [
      {
        id: 'par1',
        kind: 'parallel',
        title: 'Parallel',
        joinPolicy: 'all',
        branches: [
          { id: 'p_a', kind: 'agent_step', title: 'A', botTarget: '$chief', promptTemplate: 'A' }
        ]
      },
      {
        id: 'br1',
        kind: 'branch',
        title: 'Branch',
        when: { path: 'input.flag', op: '=', value: true },
        thenSteps: [
          { id: 'b_a', kind: 'agent_step', title: 'BA', botTarget: '$chief', promptTemplate: 'BA' }
        ]
      },
      {
        id: 'hold',
        kind: 'gate_step',
        title: 'Approve',
        gate: { kind: 'human_approval', title: 'Review' },
        onFail: 'pause'
      },
      {
        id: 'after-gate',
        kind: 'agent_step',
        title: 'Finalize',
        botTarget: '$chief',
        promptTemplate: 'par={{steps.par1.branches.p_a.summary}} br={{steps.br1.branch}} child={{steps.b_a.summary}}'
      }
    ])
    await store.upsertDefinition(containerDef)
    const run1 = await engine.startRun({
      pipelineId: containerDef.pipelineId,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true,
      input: { flag: true }
    })
    const paused1 = await engine.waitForRun(run1.runId)
    expect(paused1?.status).toBe('input-required')

    await engine.decideGate(run1.runId, 'approved')
    const done1 = await engine.waitForRun(run1.runId)
    expect(done1?.status).toBe('completed')
    expect(resumeProbePrompt).toBe('par=val:p_a br=then child=val:b_a')

    // Part (c): rejected escalated loop clears escalatedLoopNodeId so resume re-enters loop instead of skipping it!
    const loopDef = makeDef('pipe-loop-reject', [
      {
        id: 'risk-loop',
        kind: 'loop',
        title: 'Risk Review Loop',
        maxIterations: 1,
        onExhausted: 'escalate',
        body: [
          {
            id: 'maker',
            kind: 'agent_step',
            title: 'Maker',
            botTarget: '$chief',
            promptTemplate: 'Draft'
          },
          {
            id: 'check',
            kind: 'gate_step',
            title: 'Check OK',
            gate: { kind: 'json_path', condition: { path: 'output.ok', op: '=', value: true } },
            onFail: 'loop_continue'
          }
        ]
      }
    ])
    await store.upsertDefinition(loopDef)
    const run2 = await engine.startRun({
      pipelineId: loopDef.pipelineId,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const escalated = await engine.waitForRun(run2.runId)
    expect(escalated?.status).toBe('input-required')
    expect(escalated?.cursor.escalatedLoopNodeId).toBe('risk-loop')

    const rejected = await engine.decideGate(run2.runId, 'rejected')
    expect(rejected?.status).toBe('failed')
    expect(rejected?.cursor.escalatedLoopNodeId).toBeNull()

    // Force an older persisted cursor with stale escalatedLoopNodeId to verify resumeTerminalPipelineRun clears it too.
    await store.updateRunState(run2.runId, ['failed'], {
      cursor: { ...rejected!.cursor, escalatedLoopNodeId: 'risk-loop' },
      updatedAt: Date.now()
    })
    const resumed = await engine.resumeRun(run2.runId)
    expect(resumed?.cursor.escalatedLoopNodeId).toBeNull()
    const afterResume = await engine.waitForRun(run2.runId)
    // Because loop re-ran (loopAttempt became 2, still < 3), it escalates again instead of silently completing!
    expect(loopAttempt).toBe(2)
    expect(afterResume?.status).toBe('input-required')
  })

  it('[P1-28b/d] preserves completed parallel sibling cost/progress on interrupt pause and reuses paused subpipeline stepExecId', async () => {
    const store = openTestStore()
    let fastCalls = 0
    let slowCalls = 0
    let approvalProposals = 0
    let slowStartedResolve: (() => void) | null = null
    const slowStarted = new Promise<void>((r) => {
      slowStartedResolve = r
    })

    const engine = new PelagoPipelineEngine({
      store: () => store,
      ...makeCommonEngineDeps(),
      createApprovalProposal: async () => {
        approvalProposals += 1
        return `prop-${approvalProposals}`
      },
      executeAgentStep: async (ctx, node) => {
        if (node.id === 'fast') {
          fastCalls += 1
          return {
            executionMode: 'direct_http',
            botId: 'bot-fast',
            modelUsed: 'test-model',
            sessionId: null,
            delegationId: null,
            output: { summary: 'fast-done' },
            artifactIds: [],
            verification: null,
            costUsd: 0.25
          }
        }
        if (node.id === 'slow') {
          slowCalls += 1
          slowStartedResolve?.()
          if (slowCalls === 1) {
            await new Promise<void>((_res, rej) => {
              if (ctx.signal.aborted) { rej(ctx.signal.reason) }
              ctx.signal.addEventListener('abort', () => rej(ctx.signal.reason), { once: true })
            })
          }
          return {
            executionMode: 'direct_http',
            botId: 'bot-slow',
            modelUsed: 'test-model',
            sessionId: null,
            delegationId: null,
            output: { summary: 'slow-done' },
            artifactIds: [],
            verification: null,
            costUsd: 0.1
          }
        }
        return {
          executionMode: 'direct_http',
          botId: 'bot-sub',
          modelUsed: 'test-model',
          sessionId: null,
          delegationId: null,
          output: { summary: `ok:${node.id}` },
          artifactIds: [],
          verification: null,
          costUsd: 0.05
        }
      }
    })

    const parDef = makeDef('pipe-par-interrupt', [
      {
        id: 'par',
        kind: 'parallel',
        title: 'Fan Out',
        joinPolicy: 'all',
        branches: [
          { id: 'fast', kind: 'agent_step', title: 'Fast', botTarget: '$chief', promptTemplate: 'fast' },
          { id: 'slow', kind: 'agent_step', title: 'Slow', botTarget: '$chief', promptTemplate: 'slow' }
        ]
      }
    ])
    await store.upsertDefinition(parDef)

    const started = await engine.startRun({
      pipelineId: parDef.pipelineId,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    await slowStarted
    await new Promise((r) => setTimeout(r, 25))
    const paused = await engine.pauseRun(started.runId, true)
    expect(paused?.status).toBe('input-required')
    expect(paused?.cursor.completedNodeIds).toContain('fast')
    expect(paused?.totalCostUsd).toBeCloseTo(0.25, 4)

    await engine.resumeRun(started.runId)
    const finished = await engine.waitForRun(started.runId)
    expect(finished?.status).toBe('completed')
    // Fast sibling was already completed and must NOT be re-executed or double-billed!
    expect(fastCalls).toBe(1)
    expect(finished?.totalCostUsd).toBeCloseTo(0.35, 4)

    // Part (d): subpipeline pause/resume reuses stepExecId without duplicating step records or proposals.
    const childDef = makeDef('pipe-child-sub', [
      {
        id: 'child-approve',
        kind: 'gate_step',
        title: 'Child Gate',
        gate: { kind: 'human_approval', title: 'Approve child' },
        onFail: 'pause'
      },
      { id: 'child-finish', kind: 'agent_step', title: 'Finish', botTarget: '$chief', promptTemplate: 'done' }
    ])
    const parentDef = makeDef('pipe-parent-sub', [
      { id: 'call-child', kind: 'subpipeline', title: 'Run Child', pipelineId: 'pipe-child-sub' }
    ])
    await store.upsertDefinition(childDef)
    await store.upsertDefinition(parentDef)

    const parentRun = await engine.startRun({
      pipelineId: parentDef.pipelineId,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const pausedParent = await engine.waitForRun(parentRun.runId)
    expect(pausedParent?.status).toBe('input-required')
    const stepsBeforeResume = (await store.listStepExecutions(parentRun.runId)).filter(
      (s) => s.nodeId === 'call-child'
    )
    expect(stepsBeforeResume).toHaveLength(1)

    const childRunId = pausedParent?.cursor.pendingSubpipelineRunIds?.['call-child']
    expect(childRunId).toBeTruthy()
    // Only the child gate creates an approval proposal; parent pause skips creating a duplicate!
    expect(approvalProposals).toBe(1)
    await engine.decideGate(childRunId!, 'approved')
    await engine.waitForRun(childRunId!)
    await engine.resumeRun(parentRun.runId)
    const completedParent = await engine.waitForRun(parentRun.runId)
    expect(completedParent?.status).toBe('completed')
    expect(approvalProposals).toBe(1)
    const stepsAfterResume = (await store.listStepExecutions(parentRun.runId)).filter(
      (s) => s.nodeId === 'call-child'
    )
    expect(stepsAfterResume).toHaveLength(1)
    expect(stepsAfterResume[0]!.stepExecId).toBe(stepsBeforeResume[0]!.stepExecId)
    expect(stepsAfterResume[0]!.attempt).toBe(2)
  })

  it('[P1-30] penalizes antonym/polarity reversals, fixes small-number diff, and isolates step overrides from shared subpipelines', () => {
    const zhOpposite = compareSingleOutputRecord(
      { summary: '本季度营收同比增长 18%，建议通过审批并买入。' },
      { summary: '本季度营收同比下降 18%，不建议通过审批，建议卖出。' }
    )
    expect(zhOpposite).toBeLessThanOrEqual(0.3)

    const enOpposite = compareSingleOutputRecord(
      { summary: 'Revenue increased 15%, approved to proceed safely.' },
      { summary: 'Revenue decreased 15%, not approved and unsafe to proceed.' }
    )
    expect(enOpposite).toBeLessThanOrEqual(0.3)

    const smallNumScore = compareSingleOutputRecord(
      { summary: 'rate', ratio: 0.01 },
      { summary: 'rate', ratio: 0.05 }
    )
    // `0.01` vs `0.05` has 80% relative error (ratio value score = 0.2), NOT 1.0!
    expect(smallNumScore).toBeLessThan(0.85)

    // Step override on root `step-1` must NEVER pollute shared child subpipeline's `step-1`.
    const sharedChild = makeDef('shared-child', [
      { id: 'step-1', kind: 'agent_step', title: 'Child Step 1', botTarget: '$chief', promptTemplate: 'child' }
    ])
    const rootPipe = makeDef('root-pipe', [
      { id: 'step-1', kind: 'agent_step', title: 'Root Step 1', botTarget: '$chief', promptTemplate: 'root' },
      { id: 'sub', kind: 'subpipeline', title: 'Invoke Shared', pipelineId: 'shared-child' }
    ])
    const unscoped = applyModelOverridesAcrossPipelines('root-pipe', [rootPipe, sharedChild], [
      { targetKind: 'step', targetId: 'step-1', tier: 'economy' }
    ])
    expect(unscoped.rootPlan?.updatedStepIds).toEqual(['step-1'])
    expect(unscoped.childPlans).toHaveLength(0)

    const explicitlyScoped = applyModelOverridesAcrossPipelines('root-pipe', [rootPipe, sharedChild], [
      { targetKind: 'step', targetId: 'shared-child/step-1', tier: 'economy' }
    ])
    expect(explicitlyScoped.childPlans.map((c) => c.pipeline.pipelineId)).toEqual(['shared-child'])
  })

  it('[P2-50] cleans persisted state when last cron disabled, retries startup lock error for cold catch-up, and deduplicates DST fall-back minutes', async () => {
    vi.useFakeTimers()
    // DST fall-back in America/New_York: 2026-11-01 01:00/01:30 occurs twice (EDT then EST).
    const beforeFallBack = Date.parse('2026-11-01T04:55:00.000Z') // 00:55 EDT
    const r1 = computeNextPipelineCronRun('0,30 1 * * *', beforeFallBack, 'America/New_York')
    expect(r1).toBe(Date.parse('2026-11-01T05:00:00.000Z')) // 01:00 EDT
    const r2 = computeNextPipelineCronRun('0,30 1 * * *', r1!, 'America/New_York')
    expect(r2).toBe(Date.parse('2026-11-01T05:30:00.000Z')) // 01:30 EDT
    const r3 = computeNextPipelineCronRun('0,30 1 * * *', r2!, 'America/New_York')
    // Must skip repeated 01:00 EST (06:00Z) & 01:30 EST (06:30Z) and advance to next day 2026-11-02 01:00 EST!
    expect(r3).toBe(Date.parse('2026-11-02T06:00:00.000Z'))

    // Window catch-up during repeated EST hour must NOT return the repeated 06:30Z slot.
    const latestInWindow = computeLatestPipelineCronRunInWindow(
      '0,30 1 * * *',
      Date.parse('2026-11-01T05:45:00.000Z'),
      Date.parse('2026-11-01T06:45:00.000Z'),
      'America/New_York'
    )
    expect(latestInWindow).toBeNull()

    // Scheduler startup read lock retry + empty cleanup persistence on disabling last cron.
    let nowMs = Date.parse('2026-04-02T09:10:00.000Z')
    let failRead = true
    let persisted: Record<string, number> = { 'cron-1': 1 }
    let defs: PelagoPipelineDefinition[] = [
      makeDef('cron-1', [{ id: 's1', kind: 'agent_step', title: 'S1', botTarget: '$chief', promptTemplate: 'hi' }], {
        updatedAt: Date.parse('2026-04-01T00:00:00.000Z'),
        schedule: {
          enabled: true,
          cron: '0 9 * * *',
          timezone: 'UTC',
          catchUpWindowMinutes: 60,
          skipIfRunning: true
        }
      })
    ]
    const fired: string[] = []
    const scheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => defs,
      countActiveRuns: async () => 0,
      startScheduledRun: async (d) => {
        fired.push(d.pipelineId)
      },
      stateStore: {
        read: async () => {
          if (failRead) { throw new Error('EBUSY transient lock') }
          return { ...persisted }
        },
        write: async (slots) => {
          persisted = { ...slots }
        }
      },
      now: () => nowMs
    })

    await scheduler.sync()
    // Startup state read failed -> cold catch-up deferred, short retry timer armed!
    expect(fired).toEqual([])
    expect(scheduler.hasActiveTimer).toBe(true)

    failRead = false
    nowMs += 5_000
    await vi.advanceTimersByTimeAsync(5_000)
    // Retry succeeded -> cold catch-up executed!
    expect(fired).toEqual(['cron-1'])
    expect(Object.keys(persisted)).toEqual(['cron-1'])

    // Disabling the last scheduled pipeline must persist empty `{}` to clean state on disk.
    defs = []
    await scheduler.sync()
    expect(persisted).toEqual({})
    scheduler.dispose()
  })
})
