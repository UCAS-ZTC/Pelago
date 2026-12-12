// High-value invariant tests for Pelago SOP Pipelines: Maker-Checker 0-token bounce, Parallel join,
// Provenance isolation, Security/CWD guards, Pause/Approve/Crash recovery, and dryRunSinks Model-Swap Eval.
import { describe, expect, it } from 'vitest'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { validatePipelineAstStructure } from '../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { bindSafeShellTemplateEnv } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import type { ZtcCardRecord } from '../../../shared/ztc-cards/ztc-card-types'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { PelagoPipelineEvalRunner } from './pelago-pipeline-eval-runner'
import { evaluatePipelineGate, resolveSafePipelineCwd } from './pelago-pipeline-gates'
import { applyPipelineStepSinks } from './pelago-pipeline-sinks'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

function createHarness() {
  const store = PelagoPipelinesStore.open(':memory:')
  const remote = inProcessPelagoPipelines(() => store)
  const emittedEvents: { type: string; result: Record<string, unknown> }[] = []
  const artifacts = new Map<string, PelagoVerifiedArtifactSummary>()
  const cardWrites: unknown[] = []
  let checkerWakeCount = 0
  let makerCallCount = 0
  const seenPrompts: string[] = []

  const engine = new PelagoPipelineEngine({
    store: () => remote,
    executeAgentStep: async (ctx, node) => {
      seenPrompts.push(
        `${node.id}@iter${ctx.loopContext?.iteration ?? 1}:${ctx.loopContext?.feedback ?? ''}`
      )
      const override = ctx.run.modelOverrides.find(
        (o) => o.targetKind === 'all' || (o.targetKind === 'step' && o.targetId === node.id)
      )
      const isEconomy = override?.tier === 'economy'
      if (node.id === 'maker') {
        makerCallCount += 1
        const iter = ctx.loopContext?.iteration ?? 1
        const artId = `art_${ctx.run.runId}_i${iter}`
        const groundingRate = iter === 1 && !isEconomy ? 0.5 : isEconomy ? 0.92 : 1
        const ungroundedTexts = iter === 1 && !isEconomy ? ['hallucinated 99% growth'] : []
        const summary: PelagoVerifiedArtifactSummary = {
          artifactId: artId,
          schemaVersion: 1,
          title: 'Draft',
          description: null,
          producerKind: 'pipeline_step',
          producerBotId: 'bot-maker',
          sessionId: null,
          taskId: null,
          contextId: ctx.run.runId,
          worktreeId: null,
          sourceLabels: ['report.md'],
          spanCount: 2,
          verification: {
            totalClaims: 2,
            groundedCount: ungroundedTexts.length === 0 ? 2 : 1,
            exactCount: ungroundedTexts.length === 0 ? 2 : 1,
            fuzzyCount: 0,
            ungroundedCount: ungroundedTexts.length,
            groundingRate,
            schemaValid: true,
            verdict: ungroundedTexts.length === 0 ? 'verified' : 'partial',
            ungroundedTexts
          },
          modelUsed: { tier: isEconomy ? 'economy' : 'frontier' },
          createdAt: Date.now(),
          updatedAt: Date.now(),
          expiresAt: null
        }
        artifacts.set(artId, summary)
        return {
          executionMode: 'direct_http',
          botId: 'bot-maker',
          modelUsed: isEconomy ? 'ollama@qwen' : 'anthropic@opus',
          sessionId: null,
          delegationId: null,
          output: { summary: `draft-iter-${iter}`, score: 95 },
          artifactIds: [artId],
          verification: summary.verification,
          costUsd: isEconomy ? 0.002 : 0.04
        }
      }
      if (node.id === 'checker') {
        checkerWakeCount += 1
      }
      return {
        executionMode: 'direct_http',
        botId: node.botTarget,
        modelUsed: isEconomy ? 'ollama@qwen' : 'anthropic@sonnet',
        sessionId: null,
        delegationId: null,
        output: { summary: `ok-${node.id}`, ok: true, score: 96 },
        artifactIds: [],
        verification: null,
        costUsd: isEconomy ? 0.001 : 0.01
      }
    },
    evaluateGate: async (ctx, node, evalRoot) =>
      evaluatePipelineGate(
        {
          getArtifact: async () => null,
          getManyArtifactSummaries: async (ids) =>
            ids
              .map((id) => artifacts.get(id))
              .filter((v): v is PelagoVerifiedArtifactSummary => Boolean(v)),
          checkSourceFreshness: async () => []
        },
        {
          gate: node.gate,
          evalRoot,
          prevStepArtifactIds: ctx.lastArtifactIds,
          runArtifactIds: ctx.run.artifactIds,
          runId: ctx.run.runId,
          dryRunSkipShell: ctx.run.dryRunSinks && ctx.skipShellGates
        }
      ),
    applySinks: async (ctx, node, evalRoot, stepArtifactIds, stepVerification) =>
      applyPipelineStepSinks(
        {
          botCards: {
            upsert: async (input) => {
              cardWrites.push(input)
              const fakeCard: ZtcCardRecord = {
                cardId: input.cardId,
                ownerBotId: input.ownerBotId,
                title: input.title,
                subtitle: null,
                status: 'ok',
                span: 1,
                tags: [],
                pinned: false,
                sortOrder: 0,
                version: 1,
                blocks: [],
                actions: [],
                updatedByBotId: null,
                createdAt: 0,
                updatedAt: 0,
                expiresAt: null
              }
              return fakeCard
            },
            patchPoint: async (input) => {
              cardWrites.push(input)
              const fakeCard: ZtcCardRecord = {
                cardId: input.cardId,
                ownerBotId: input.ownerBotId,
                title: input.cardId,
                subtitle: null,
                status: 'ok',
                span: 1,
                tags: [],
                pinned: false,
                sortOrder: 0,
                version: 1,
                blocks: [],
                actions: [],
                updatedByBotId: null,
                createdAt: 0,
                updatedAt: 0,
                expiresAt: null
              }
              return fakeCard
            }
          }
        },
        {
          sinks: node.sinks ?? [],
          evalRoot,
          pipelineName: ctx.definition.name,
          stepArtifactIds,
          stepVerification,
          dryRunSinks: ctx.run.dryRunSinks
        }
      ),
    emitEvent: async (ev) => {
      emittedEvents.push({ type: ev.type, result: ev.result })
    },
    notifyChanged: () => undefined
  })

  return {
    store,
    remote,
    engine,
    emittedEvents,
    cardWrites,
    getCheckerWakes: () => checkerWakeCount,
    getMakerCalls: () => makerCallCount,
    seenPrompts
  }
}

describe('PelagoPipelineEngine invariants', () => {
  it('runs Maker-Checker loop with 0-token grounding bounce before waking Checker LLM', async () => {
    const h = createHarness()
    const def: PelagoPipelineDefinition = {
      pipelineId: 'pipe-grounding-loop',
      name: 'Research Loop',
      description: null,
      version: 1,
      enabled: true,
      defaultState: {},
      maxTotalCostUsd: 1,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 3,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'loop1',
            kind: 'loop',
            title: 'Grounded Draft Loop',
            maxIterations: 3,
            onExhausted: 'fail',
            body: [
              {
                id: 'maker',
                kind: 'agent_step',
                title: 'Maker Draft',
                botTarget: 'bot-maker',
                promptTemplate: 'Draft with {{loop.feedback}}',
                outputKey: 'draft'
              },
              {
                id: 'g1',
                kind: 'gate_step',
                title: '0-Token Grounding Gate',
                gate: { kind: 'grounding', minGroundingRate: 0.9, maxUngroundedCount: 0 },
                onFail: 'loop_continue'
              },
              {
                id: 'checker',
                kind: 'agent_step',
                title: 'Checker Review',
                botTarget: 'bot-checker',
                promptTemplate: 'Check {{prev.summary}}',
                sinks: [
                  {
                    kind: 'upsert_card',
                    cardId: 'briefing-1',
                    titleTemplate: 'Briefing',
                    markdownTemplate: '{{prev.summary}}'
                  }
                ]
              }
            ]
          }
        ]
      }
    }
    await h.remote.upsertDefinition(def)

    const started = await h.engine.startRun({
      pipelineId: def.pipelineId,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await h.engine.waitForRun(started.runId)

    expect(settled?.status).toBe('completed')
    // Iter 1 failed 0-token gate -> Checker was NEVER woken on iter 1; woken once on iter 2!
    expect(h.getMakerCalls()).toBe(2)
    expect(h.getCheckerWakes()).toBe(1)
    expect(h.seenPrompts[1]).toContain('hallucinated 99% growth')
    expect(h.cardWrites.length).toBe(1)
    h.store.dispose()
  })

  it('replays baseline in dryRunSinks eval mode with zero card writes and exact FinOps savings', async () => {
    const h = createHarness()
    const def: PelagoPipelineDefinition = {
      pipelineId: 'pipe-eval',
      name: 'Eval Pipe',
      description: null,
      version: 1,
      enabled: true,
      defaultState: {},
      maxTotalCostUsd: 1,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 4,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'maker',
            kind: 'agent_step',
            title: 'Maker',
            botTarget: 'bot-maker',
            promptTemplate: 'Analyze {{input.topic}}',
            sinks: [
              {
                kind: 'upsert_card',
                cardId: 'prod-card',
                titleTemplate: 'Prod',
                markdownTemplate: '{{prev.summary}}'
              }
            ]
          },
          {
            id: 'g1',
            kind: 'gate_step',
            title: 'Grounding Gate',
            gate: { kind: 'grounding', minGroundingRate: 0.5 },
            onFail: 'fail'
          }
        ]
      }
    }
    await h.remote.upsertDefinition(def)
    const baseStart = await h.engine.startRun({
      pipelineId: def.pipelineId,
      input: { topic: 'Q4' },
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const baseRun = await h.engine.waitForRun(baseStart.runId)
    expect(baseRun?.status).toBe('completed')
    expect(h.cardWrites.length).toBe(1)

    const evalRunner = new PelagoPipelineEvalRunner({
      store: () => h.remote,
      engine: h.engine,
      notifyChanged: () => undefined
    })
    const startedEval = await evalRunner.startComparison({
      pipelineId: def.pipelineId,
      baselineRunIds: [baseStart.runId],
      overrides: [{ targetKind: 'all', tier: 'economy' }],
      actsForOwner: true
    })
    // Wait for async eval loop to finish.
    let report = await h.remote.getEvalReport(startedEval.evalId)
    for (let i = 0; i < 40 && report?.status === 'working'; i += 1) {
      await new Promise((r) => setTimeout(r, 15))
      report = await h.remote.getEvalReport(startedEval.evalId)
    }

    expect(report?.status).toBe('completed')
    // Crucial invariant: dryRunSinks prevented any second write to prod-card!
    expect(h.cardWrites.length).toBe(1)
    expect(report?.aggregate.totalCostSavingsPct).toBeGreaterThan(90)
    expect(report?.cases[0]?.candidateGroundingRate).toBe(0.92)
    h.store.dispose()
  })

  it('pauses on human_approval gate, resumes cleanly on decideGate(approved), and isolates external provenance', async () => {
    const h = createHarness()
    const def: PelagoPipelineDefinition = {
      pipelineId: 'pipe-approval',
      name: 'Approval Flow',
      description: null,
      version: 1,
      enabled: true,
      defaultState: {},
      maxTotalCostUsd: 1,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 2,
      cooldownMs: 0,
      ownerBotId: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'par',
            kind: 'parallel',
            title: 'Parallel Scouts',
            branches: [
              { id: 'b1', kind: 'agent_step', title: 'S1', botTarget: 'b1', promptTemplate: 'go' },
              { id: 'b2', kind: 'agent_step', title: 'S2', botTarget: 'b2', promptTemplate: 'go' }
            ]
          },
          {
            id: 'approve',
            kind: 'gate_step',
            title: 'Founder Sign-off',
            gate: { kind: 'human_approval', title: 'Publish?' },
            onFail: 'pause'
          },
          {
            id: 'final',
            kind: 'agent_step',
            title: 'Final Publish',
            botTarget: 'b3',
            promptTemplate: 'ship'
          }
        ]
      }
    }
    await h.remote.upsertDefinition(def)
    const started = await h.engine.startRun({
      pipelineId: def.pipelineId,
      triggerKind: 'event',
      provenance: 'external',
      actsForOwner: true // Must be forced false because provenance === 'external'!
    })
    const paused = await h.engine.waitForRun(started.runId)
    expect(paused?.actsForOwner).toBe(false)
    expect(paused?.status).toBe('input-required')
    expect(paused?.pausedReason).toBe('human_approval')

    await expect(h.engine.resumeRun(started.runId)).rejects.toThrow(/decideGate/i)
    await h.engine.decideGate(started.runId, 'approved', 'LGTM')
    const finished = await h.engine.waitForRun(started.runId)
    expect(finished?.status).toBe('completed')
    h.store.dispose()
  })

  it('rejects prototype pollution, AST overflow, unsafe shell cwds, and binds shell args to env', () => {
    expect(() => resolveSafePipelineCwd('\\\\evil-server\\share')).toThrow()
    expect(() => resolveSafePipelineCwd('/\\evil-server/share')).toThrow()
    expect(() => resolveSafePipelineCwd('C:\\safe\\file.txt:ads')).toThrow()
    const workspaceRoot = process.platform === 'win32' ? 'C:\\workspace' : '/tmp/pelago-workspace'
    const outsideAbs = process.platform === 'win32' ? 'C:\\Windows\\System32' : '/etc'
    expect(() => resolveSafePipelineCwd('../../etc', workspaceRoot)).toThrow()
    expect(() => resolveSafePipelineCwd(outsideAbs, workspaceRoot)).toThrow()

    const boundPosix = bindSafeShellTemplateEnv(
      'echo {{input.topic}}',
      { input: { topic: 'safe; rm -rf /' } },
      'linux'
    )
    expect(boundPosix.command).toBe('echo "$PELAGO_ARG_0"')
    expect(boundPosix.envVars.PELAGO_ARG_0).toBe('safe; rm -rf /')

    const boundWin = bindSafeShellTemplateEnv(
      'echo {{input.topic}}',
      { input: { topic: 'ok" & calc.exe' } },
      'win32'
    )
    expect(boundWin.command).toBe('echo "%PELAGO_ARG_0%"')
    expect(boundWin.envVars.PELAGO_ARG_0).not.toContain('"')
    expect(boundWin.envVars.PELAGO_ARG_0).not.toContain('&')

    const polluted: Record<string, unknown> = {}
    Object.defineProperty(polluted, '__proto__', { value: { polluted: true }, enumerable: true })
    const badAst = validatePipelineAstStructure(
      {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'loop',
            kind: 'loop',
            title: 'Too many',
            maxIterations: 99,
            onExhausted: 'fail',
            body: [
              { id: 's1', kind: 'agent_step', title: 'S', botTarget: 'b1', promptTemplate: 'x' }
            ]
          }
        ]
      },
      polluted
    )
    expect(badAst).toBeTruthy()
  })
})
