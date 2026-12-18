// Regression tests for V22-03: symmetric 0-token json_path gate, branch, and loop.exitWhen path resolution.
import { afterEach, describe, expect, it } from 'vitest'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  evaluatePipelineJsonCondition,
  resolvePipelineConditionForEvalRoot,
  resolvePipelineEvalPath
} from './pelago-pipeline-condition-eval'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { evaluatePipelineGate } from './pelago-pipeline-gates'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const emptyGateDeps = {
  getArtifact: async () => null,
  getManyArtifactSummaries: async () => [],
  checkSourceFreshness: async () => []
}

const stores: PelagoPipelinesStore[] = []

afterEach(() => {
  while (stores.length > 0) {
    stores.pop()?.dispose()
  }
})

function makeDef(pipelineId: string, steps: PelagoPipelineNode[]): PelagoPipelineDefinition {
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
    updatedAt: now
  }
}

describe('V22-03: SOP 0-Token json_path Gate & Control-Node Condition Path Symmetry', () => {
  it('resolves bare condition.path against prev/output identically to requiredKeys', async () => {
    const evalRoot = {
      prev: { readyForFix: true, bugCount: 2, summary: 'Two issues found' }
    }
    const res = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        requiredKeys: ['readyForFix', 'bugCount', 'summary'],
        condition: { path: 'readyForFix', op: '=', value: true }
      },
      evalRoot,
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-bare'
    })
    expect(res.passed).toBe(true)
    expect(res.reasonCode).toBe('json_passed')

    // Falls back to output.<key> when prev does not carry the key.
    const outputOnly = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        requiredKeys: ['readyForFix'],
        condition: { path: 'readyForFix', op: '=', value: true }
      },
      evalRoot: { prev: {}, output: { readyForFix: true } },
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-output-fallback'
    })
    expect(outputOnly.passed).toBe(true)
  })

  it('strips optional leading $. prefix for top-level and nested paths in both condition and requiredKeys', async () => {
    const evalRoot = {
      prev: { readyForFix: true, nested: { score: 94, items: [{ status: 'ok' }] } },
      output: { readyForFix: true, nested: { score: 94, items: [{ status: 'ok' }] } }
    }

    const topRes = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        requiredKeys: ['$.readyForFix', '$.nested.score'],
        condition: { path: '$.readyForFix', op: '=', value: true }
      },
      evalRoot,
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-dollar-top'
    })
    expect(topRes.passed).toBe(true)

    const nestedRes = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        condition: { path: '$.nested.score', op: '>=', value: 90 }
      },
      evalRoot,
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-dollar-nested'
    })
    expect(nestedRes.passed).toBe(true)

    const bareNestedRes = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        condition: { path: 'nested.items.0.status', op: '=', value: 'ok' }
      },
      evalRoot,
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-bare-nested'
    })
    expect(bareNestedRes.passed).toBe(true)
  })

  it('resolves compound all/any and nested condition groups symmetrically', async () => {
    const evalRoot = {
      prev: { readyForFix: true, bugCount: 2, severity: 'high' },
      output: { readyForFix: true, bugCount: 2, severity: 'high' }
    }

    const allRes = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        condition: {
          all: [
            { path: 'readyForFix', op: '=', value: true },
            { path: 'bugCount', op: '>=', value: 2 },
            {
              any: [
                { path: '$.severity', op: '=', value: 'critical' },
                { path: 'severity', op: '=', value: 'high' }
              ]
            }
          ]
        }
      },
      evalRoot,
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-compound'
    })
    expect(allRes.passed).toBe(true)

    const resolved = resolvePipelineConditionForEvalRoot(
      {
        all: [
          { path: 'readyForFix', op: '=', value: true },
          { path: '$.bugCount', op: '>=', value: 2 }
        ]
      },
      evalRoot
    )
    expect(resolved).toEqual({
      all: [
        { path: 'prev.readyForFix', op: '=', value: true },
        { path: 'prev.bugCount', op: '>=', value: 2 }
      ]
    })
  })

  it('preserves explicit root paths and blocks fallback for reserved root namespaces and forbidden keys', async () => {
    const evalRoot = {
      input: { x: 7 },
      state: { approved: true },
      steps: { synth: { readyForFix: true } },
      prev: {
        readyForFix: true,
        input: { x: 999, spoofed: true },
        state: { spoofed: true },
        verification: { verdict: 'verified' }
      },
      output: { readyForFix: true },
      verification: {}
    }

    expect(evaluatePipelineJsonCondition({ path: 'prev.readyForFix', op: '=', value: true }, evalRoot)).toBe(true)
    expect(evaluatePipelineJsonCondition({ path: 'input.x', op: '=', value: 7 }, evalRoot)).toBe(true)
    expect(evaluatePipelineJsonCondition({ path: 'steps.synth.readyForFix', op: '=', value: true }, evalRoot)).toBe(true)
    expect(evaluatePipelineJsonCondition({ path: 'output.readyForFix', op: '=', value: true }, evalRoot)).toBe(true)
    expect(evaluatePipelineJsonCondition({ path: '$.steps.synth.readyForFix', op: '=', value: true }, evalRoot)).toBe(true)

    // Explicit reserved root keys MUST NOT fall back to untrusted `prev.<reserved>.*`.
    expect(resolvePipelineEvalPath(evalRoot, 'input.spoofed')).toBe('input.spoofed')
    expect(evaluatePipelineJsonCondition({ path: 'input.spoofed', op: '=', value: true }, evalRoot)).toBe(false)
    expect(evaluatePipelineJsonCondition({ path: 'state.spoofed', op: '=', value: true }, evalRoot)).toBe(false)
    expect(
      evaluatePipelineJsonCondition({ path: 'verification.verdict', op: '=', value: 'verified' }, evalRoot)
    ).toBe(false)

    // Forbidden prototype keys fail closed.
    expect(evaluatePipelineJsonCondition({ path: '$.__proto__.polluted', op: 'exists' }, evalRoot)).toBe(false)
    expect(evaluatePipelineJsonCondition({ path: 'constructor.prototype', op: 'exists' }, evalRoot)).toBe(false)
  })

  it('still fails properly on false conditions and falsy mismatches without false positives', async () => {
    const evalRoot = {
      prev: { readyForFix: false, bugCount: 1, summary: 'Not ready' },
      output: { readyForFix: false, bugCount: 1, summary: 'Not ready' }
    }

    const falseCond = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        requiredKeys: ['readyForFix', 'bugCount', 'summary'],
        condition: { path: 'readyForFix', op: '=', value: true }
      },
      evalRoot,
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-false'
    })
    expect(falseCond.passed).toBe(false)
    expect(falseCond.reasonCode).toBe('json_failed')
    expect(falseCond.reason).toBe('JSON condition evaluated to false.')

    const compoundFalse = await evaluatePipelineGate(emptyGateDeps, {
      gate: {
        kind: 'json_path',
        condition: {
          all: [
            { path: 'readyForFix', op: '=', value: false },
            { path: 'bugCount', op: '>=', value: 2 }
          ]
        }
      },
      evalRoot,
      prevStepArtifactIds: [],
      runArtifactIds: [],
      runId: 'run-compound-false'
    })
    expect(compoundFalse.passed).toBe(false)

    // Explicit match against falsy boolean works properly.
    expect(evaluatePipelineJsonCondition({ path: 'readyForFix', op: '=', value: false }, evalRoot)).toBe(true)
    expect(evaluatePipelineJsonCondition({ path: '$.missingField', op: 'exists' }, evalRoot)).toBe(false)
    expect(evaluatePipelineJsonCondition({ path: '$.missingField', op: '!exists' }, evalRoot)).toBe(true)
  })

  it('applies bare and $. path resolution in branch and loop.exitWhen during live engine runs', async () => {
    const rawStore = PelagoPipelinesStore.open(':memory:')
    stores.push(rawStore)
    const store = inProcessPelagoPipelines(() => rawStore)
    let makerAttempts = 0
    const executedNodes: string[] = []

    const engine = new PelagoPipelineEngine({
      store: () => store,
      executeAgentStep: async (_ctx, node) => {
        executedNodes.push(node.id)
        if (node.id === 'maker') {
          makerAttempts += 1
          return {
            executionMode: 'direct_http',
            botId: 'bot-maker',
            modelUsed: 'test-model',
            sessionId: null,
            delegationId: null,
            output: { readyForFix: makerAttempts >= 2, route: 'fast', bugCount: 2 },
            artifactIds: [],
            verification: null,
            costUsd: 0.001
          }
        }
        return {
          executionMode: 'direct_http',
          botId: 'bot-handler',
          modelUsed: 'test-model',
          sessionId: null,
          delegationId: null,
          output: { handled: node.id },
          artifactIds: [],
          verification: null,
          costUsd: 0.001
        }
      },
      evaluateGate: async (ctx, node, evalRoot) =>
        evaluatePipelineGate(emptyGateDeps, {
          gate: node.gate,
          evalRoot,
          prevStepArtifactIds: ctx.lastArtifactIds,
          runArtifactIds: ctx.run.artifactIds,
          runId: ctx.run.runId
        }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => undefined
    })

    const def = makeDef('pipe-v22-03-control-paths', [
      {
        id: 'loop-1',
        kind: 'loop',
        title: 'Polish Loop',
        maxIterations: 3,
        exitWhen: { path: '$.readyForFix', op: '=', value: true },
        onExhausted: 'fail',
        body: [
          {
            id: 'maker',
            kind: 'agent_step',
            title: 'Maker',
            botTarget: '$chief',
            promptTemplate: 'Analyze bugs'
          }
        ]
      },
      {
        id: 'gate-1',
        kind: 'gate_step',
        title: '0-Token JSON Gate',
        gate: {
          kind: 'json_path',
          requiredKeys: ['readyForFix', 'bugCount'],
          condition: {
            all: [
              { path: 'readyForFix', op: '=', value: true },
              { path: '$.bugCount', op: '>=', value: 2 }
            ]
          }
        },
        onFail: 'fail'
      },
      {
        id: 'branch-1',
        kind: 'branch',
        title: 'Route Check',
        when: { path: '$.route', op: '=', value: 'fast' },
        thenSteps: [
          {
            id: 'fast-step',
            kind: 'agent_step',
            title: 'Fast Path',
            botTarget: '$chief',
            promptTemplate: 'Run fast'
          }
        ],
        elseSteps: [
          {
            id: 'slow-step',
            kind: 'agent_step',
            title: 'Slow Path',
            botTarget: '$chief',
            promptTemplate: 'Run slow'
          }
        ]
      }
    ])
    await store.upsertDefinition(def)

    const started = await engine.startRun({
      pipelineId: def.pipelineId,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
    const settled = await engine.waitForRun(started.runId)

    expect(settled?.status).toBe('completed')
    expect(makerAttempts).toBe(2)
    expect(executedNodes).toEqual(['maker', 'maker', 'fast-step'])
  })
})
