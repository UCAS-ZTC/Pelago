// R1-06 crash-recovery test: 3-branch `parallel` node persists incremental branch checkpoints so
// completed branches are NEVER re-executed or double-charged after a mid-flight host restart.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const stores: PelagoPipelinesStore[] = []

afterEach(() => {
  vi.restoreAllMocks()
  for (const store of stores.splice(0)) {
    store.dispose()
  }
})

function makeParallelDefinition(now: number): PelagoPipelineDefinition {
  return {
    pipelineId: 'parallel-crash-recovery',
    name: '3-Branch Parallel Crash Recovery',
    description: null,
    ownerBotId: null,
    enabled: true,
    version: 1,
    defaultState: {},
    maxTotalCostUsd: 1,
    maxDurationMs: null,
    maxConcurrentRuns: 1,
    cooldownMs: 0,
    schedule: null,
    createdAt: now,
    updatedAt: now,
    rootNode: {
      kind: 'sequence',
      id: 'root',
      steps: [
        {
          kind: 'parallel',
          id: 'fanout',
          title: 'Fanout Branches',
          maxConcurrency: 3,
          joinPolicy: 'all',
          branches: [
            {
              kind: 'agent_step',
              id: 'branch_a',
              title: 'Branch A',
              botTarget: 'bot-a',
              promptTemplate: 'Run A'
            },
            {
              kind: 'agent_step',
              id: 'branch_b',
              title: 'Branch B',
              botTarget: 'bot-b',
              promptTemplate: 'Run B'
            },
            {
              kind: 'agent_step',
              id: 'branch_c',
              title: 'Branch C',
              botTarget: 'bot-c',
              promptTemplate: 'Run C'
            }
          ]
        }
      ]
    }
  }
}

describe('executeParallelNode (R1-06 incremental crash-recovery checkpointing)', () => {
  it('persists finished branches A & B before branch C crashes, resumes only C, and preserves exact $0.15 totalCostUsd', async () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const remote = inProcessPelagoPipelines(() => db)
    const clock = 1_750_000_000_000
    db.upsertDefinition(makeParallelDefinition(clock))

    const executions = { branch_a: 0, branch_b: 0, branch_c: 0 }
    let resolveAbDone!: () => void
    const abDone = new Promise<void>((resolve) => {
      resolveAbDone = resolve
    })
    let finishedAb = 0
    let cStarted!: () => void
    const branchCStarted = new Promise<void>((resolve) => {
      cStarted = resolve
    })

    // First engine instance: A and B complete ($0.05 each), C hangs until simulated crash (dispose).
    const engine1 = new PelagoPipelineEngine({
      store: () => remote,
      now: () => clock,
      executeAgentStep: async (ctx, node) => {
        if (node.id === 'branch_a' || node.id === 'branch_b') {
          executions[node.id] += 1
          queueMicrotask(() => {
            finishedAb += 1
            if (finishedAb === 2) {
              resolveAbDone()
            }
          })
          return {
            executionMode: 'direct_http',
            botId: node.botTarget,
            sessionId: null,
            delegationId: null,
            output: { result: `ok-${node.id}` },
            artifactIds: [],
            costUsd: 0.05,
            modelUsed: 'mock-model',
            verification: null
          }
        }
        executions.branch_c += 1
        cStarted()
        // Hang until aborted by simulated host crash.
        return await new Promise((_, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('Simulated host crash')), {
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
      createApprovalProposal: async () => 'prop-unused',
      settleApprovalProposal: async () => {}
    })

    const { runId } = await engine1.startRun({
      pipelineId: 'parallel-crash-recovery',
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })

    await Promise.all([abDone, branchCStarted])
    // Wait until both A and B incremental checkpoints are flushed to SQLite while C is still hanging.
    await vi.waitFor(() => {
      const persisted = db.getRun(runId)
      expect(persisted?.cursor.completedNodeIds).toContain('branch_a')
      expect(persisted?.cursor.completedNodeIds).toContain('branch_b')
      expect(persisted?.totalCostUsd).toBeCloseTo(0.1, 6)
    })

    // Simulate process crash: dispose engine1 without finishing branch C.
    engine1.dispose()

    // Second engine instance after host restart on the same SQLite database.
    const engine2 = new PelagoPipelineEngine({
      store: () => remote,
      now: () => clock + 5_000,
      executeAgentStep: async (_ctx, node) => {
        if (node.id === 'branch_a' || node.id === 'branch_b') {
          executions[node.id] += 1
          throw new Error(`Completed branch ${node.id} must NOT be re-executed after restart!`)
        }
        executions.branch_c += 1
        return {
          executionMode: 'direct_http',
          botId: node.botTarget,
          sessionId: null,
          delegationId: null,
          output: { result: 'ok-branch_c' },
          artifactIds: [],
          costUsd: 0.05,
          modelUsed: 'mock-model',
          verification: null
        }
      },
      evaluateGate: async () => {
        throw new Error('Unexpected gate')
      },
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => {},
      createApprovalProposal: async () => 'prop-unused',
      settleApprovalProposal: async () => {}
    })

    const recovered = await engine2.recoverInterruptedRuns()
    expect(recovered).toBeGreaterThanOrEqual(1)
    const pausedRun = db.getRun(runId)!
    expect(pausedRun.status).toBe('input-required')
    expect(pausedRun.pausedReason).toBe('interrupted')
    expect(pausedRun.cursor.completedNodeIds).toContain('branch_a')
    expect(pausedRun.cursor.completedNodeIds).toContain('branch_b')
    expect(pausedRun.totalCostUsd).toBeCloseTo(0.1, 6)

    // Resume from checkpoint: ONLY branch C executes; A and B are restored from checkpoint without re-run.
    await engine2.resumeRun(runId)
    const finalRun = await engine2.waitForRun(runId)
    expect(finalRun?.status).toBe('completed')
    expect(executions.branch_a).toBe(1)
    expect(executions.branch_b).toBe(1)
    expect(executions.branch_c).toBe(2) // 1 interrupted pre-crash + 1 resumed post-crash
    expect(finalRun?.totalCostUsd).toBeCloseTo(0.15, 6)
    const steps = db.listStepExecutions(runId)
    const parallelStep = steps.find((s) => s.nodeId === 'fanout')
    expect(parallelStep?.status).toBe('completed')
    const serializedOutput = JSON.stringify(parallelStep?.output ?? {})
    expect(serializedOutput).toContain('ok-branch_a')
    expect(serializedOutput).toContain('ok-branch_b')
    expect(serializedOutput).toContain('ok-branch_c')
    engine2.dispose()
  })
})
