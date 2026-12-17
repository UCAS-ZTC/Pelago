// Regression tests for subpipeline interrupt-pause state preservation and eval polarity raw-lexical scoring.
import { describe, expect, it } from 'vitest'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { compareSingleOutputRecord } from './pelago-pipeline-eval-similarity'
import { PipelinePauseSignal, type PipelineNodeRuntimeState } from './pelago-pipeline-signals'
import { executeSubpipelineNode } from './pelago-pipeline-subpipeline-node'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

function makeDef(
  pipelineId: string,
  steps: Extract<PelagoPipelineDefinition['rootNode'], { kind: 'sequence' }>['steps']
): PelagoPipelineDefinition {
  const now = Date.now()
  return {
    pipelineId,
    name: pipelineId,
    description: '',
    version: 1,
    enabled: true,
    rootNode: { id: `${pipelineId}_root`, kind: 'sequence', steps },
    defaultState: {},
    maxTotalCostUsd: null,
    maxDurationMs: null,
    maxConcurrentRuns: 4,
    cooldownMs: 0,
    ownerBotId: null,
    createdAt: now,
    updatedAt: now
  }
}

describe('Subpipeline interrupt-pause state preservation', () => {
  it('pauses parent run into input-required (not failed), preserves pendingSubpipelineRunIds & canceled step, does not cancel child, and resumes cleanly', async () => {
    const store = PelagoPipelinesStore.open(':memory:')
    const remote = inProcessPelagoPipelines(() => store)

    const childDef = makeDef('pipe-child-pause', [
      { id: 'c1', kind: 'agent_step', title: 'Child Slow Step', botTarget: 'b1', promptTemplate: 'work' }
    ])
    const parentDef = makeDef('pipe-parent-pause', [
      { id: 'sub1', kind: 'subpipeline', title: 'Invoke Child', pipelineId: 'pipe-child-pause', outputKey: 'childOut' },
      { id: 'p2', kind: 'agent_step', title: 'Parent Final', botTarget: 'b1', promptTemplate: 'finish' }
    ])
    await remote.upsertDefinition(childDef)
    await remote.upsertDefinition(parentDef)

    let childStartedResolve!: () => void
    const childStarted = new Promise<void>((r) => {
      childStartedResolve = r
    })
    let releaseChildResolve!: () => void
    const releaseChild = new Promise<void>((r) => {
      releaseChildResolve = r
    })
    let childExecCount = 0

    const engine = new PelagoPipelineEngine({
      store: () => remote,
      executeAgentStep: async (_ctx, node) => {
        if (node.id === 'c1') {
          childExecCount += 1
          childStartedResolve()
          await releaseChild
          return {
            executionMode: 'direct_http',
            botId: 'b1',
            modelUsed: 'm1',
            sessionId: null,
            delegationId: null,
            output: { summary: 'child finished cleanly', value: 42 },
            artifactIds: [],
            verification: null,
            costUsd: 0.01
          }
        }
        return {
          executionMode: 'direct_http',
          botId: 'b1',
          modelUsed: 'm1',
          sessionId: null,
          delegationId: null,
          output: { summary: 'parent finished cleanly' },
          artifactIds: [],
          verification: null,
          costUsd: 0.005
        }
      },
      evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: Date.now() }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    try {
      const parentRun = await engine.startRun({
        pipelineId: 'pipe-parent-pause',
        triggerKind: 'owner',
        provenance: 'owner',
        actsForOwner: true
      })
      await childStarted

      // Interrupt-pause the parent while child subpipeline is still running.
      const pausedParent = await engine.pauseRun(parentRun.runId, true)
      expect(pausedParent?.status).toBe('input-required')
      expect(pausedParent?.pausedReason).toBe('owner_paused')

      const childRunId = pausedParent?.cursor.pendingSubpipelineRunIds?.sub1
      expect(childRunId).toBeTruthy()

      const parentSteps = await remote.listStepExecutions(parentRun.runId)
      const subStep = parentSteps.find((s) => s.nodeId === 'sub1')
      expect(subStep?.status).toBe('canceled')
      expect(subStep?.errorMessage).toBe('Paused by owner')

      // Child run must NOT have been canceled by parent pause!
      const childDuringPause = await remote.getRun(childRunId!)
      expect(childDuringPause?.status).toBe('working')

      // Allow child to finish, then resume parent — parent must reuse childRunId without duplicating work.
      releaseChildResolve()
      const settledChild = await engine.waitForRun(childRunId!)
      expect(settledChild?.status).toBe('completed')

      await engine.resumeRun(parentRun.runId)
      const completedParent = await engine.waitForRun(parentRun.runId)
      expect(completedParent?.status).toBe('completed')
      expect(completedParent?.state.childOut).toEqual({ summary: 'child finished cleanly', value: 42 })
      expect(childExecCount).toBe(1)
    } finally {
      engine.dispose()
      store.dispose()
    }
  })

  it('executeSubpipelineNode preserves pendingSubpipelineRunIds and rethrows PipelinePauseSignal when aborted during executeSubpipeline', async () => {
    const controller = new AbortController()
    const savedSteps: { status: string; errorMessage: string | null; delegationId: string | null }[] = []
    const persistedPending: (Record<string, string> | undefined)[] = []

    const ctx: PipelineNodeRuntimeState = {
      run: {
        runId: 'prun_p1',
        pipelineId: 'parent',
        pipelineVersion: 1,
        pipelineName: 'parent',
        status: 'working' as const,
        pausedReason: null,
        pauseRequested: false,
        triggerKind: 'owner' as const,
        provenance: 'owner' as const,
        actsForOwner: true,
        initiatedByBotId: null,
        correlationId: 'c1',
        parentRunId: null,
        pipelineDepth: 0,
        dryRunSinks: false,
        modelOverrides: [],
        worktreeId: null,
        input: {},
        state: {},
        cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
        artifactIds: [],
        output: null,
        errorMessage: null,
        totalCostUsd: 0,
        startedAt: 1,
        settledAt: null,
        createdAt: 1,
        updatedAt: 1
      },
      definition: makeDef('parent', []),
      stepsById: {},
      lastOutput: null,
      lastArtifactIds: [],
      lastVerification: null,
      loopContext: null,
      skipShellGates: false,
      signal: controller.signal
    }

    const node = {
      id: 'sub_direct',
      kind: 'subpipeline' as const,
      title: 'Child',
      pipelineId: 'child'
    }

    await expect(
      executeSubpipelineNode(
        {
          executeAgentStep: async () => {
            throw new Error('unused')
          },
          evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
          applySinks: async () => [],
          executeSubpipeline: async (_ctx, _node, _stepExecId, _input, _existing, onChildStarted) => {
            await onChildStarted?.('prun_child_99')
            controller.abort(new PipelinePauseSignal('owner_paused'))
            // Simulate a runner throwing a generic error after abort signal fired.
            throw new Error('aborted while waiting')
          },
          saveStep: async (step) => {
            savedSteps.push({
              status: step.status,
              errorMessage: step.errorMessage,
              delegationId: step.delegationId
            })
          },
          persistRunProgress: async (run) => {
            persistedPending.push(
              run.cursor.pendingSubpipelineRunIds ? { ...run.cursor.pendingSubpipelineRunIds } : undefined
            )
          },
          appendTrajectory: async () => undefined,
          emitStepEvent: async () => undefined,
          isPauseRequested: async () => false
        },
        ctx,
        node,
        false,
        () => 1234
      )
    ).rejects.toBeInstanceOf(PipelinePauseSignal)

    expect(ctx.run.cursor.pendingSubpipelineRunIds).toEqual({ sub_direct: 'prun_child_99' })
    expect(savedSteps.at(-1)).toEqual({
      status: 'canceled',
      errorMessage: 'Paused by owner',
      delegationId: 'prun_child_99'
    })
    expect(persistedPending.at(-1)).toEqual({ sub_direct: 'prun_child_99' })
  })
})

describe('Eval similarity raw-lexical polarity consistency with structured JSON', () => {
  it('caps pure Chinese & English negation flips at <= 0.30 even when structured JSON fields match verbatim', () => {
    const zhFlipped = compareSingleOutputRecord(
      { summary: '我们可以上线', owner: 'alice', risk: 'low', checklist: ['a', 'b'] },
      { summary: '我们不可以上线', owner: 'alice', risk: 'low', checklist: ['a', 'b'] }
    )
    expect(zhFlipped).toBeLessThanOrEqual(0.3)

    const enFlipped = compareSingleOutputRecord(
      { summary: 'We should deploy this release today', owner: 'alice', env: 'prod' },
      { summary: 'We should not deploy this release today', owner: 'alice', env: 'prod' }
    )
    expect(enFlipped).toBeLessThanOrEqual(0.3)

    // Matching polarity with matching structured JSON stays high.
    const consistent = compareSingleOutputRecord(
      { summary: '我们可以按计划上线', owner: 'alice', risk: 'low' },
      { summary: '我们可以按计划上线', owner: 'alice', risk: 'low' }
    )
    expect(consistent).toBeGreaterThan(0.9)
  })
})
