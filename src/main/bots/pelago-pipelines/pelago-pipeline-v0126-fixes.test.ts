import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindSafeShellTemplateEnv } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { parseInboundA2aSendParams } from '../../pelago-a2a/pelago-a2a-server-handlers'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { reconcilePipelineProposals } from './pelago-pipeline-history-repair'
import { buildInitialPipelineRun, checkA2aReplay } from './pelago-pipeline-run-builder'
import { PelagoPipelineScheduler } from './pelago-pipeline-scheduler'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const stores: PelagoPipelinesStore[] = []
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const s of stores.splice(0)) {
    s.dispose()
  }
})

function makeDef(overrides: Partial<PelagoPipelineDefinition> = {}): PelagoPipelineDefinition {
  const now = Date.now()
  return {
    pipelineId: 'pipe-1',
    name: 'Pipe 1',
    description: null,
    ownerBotId: null,
    enabled: true,
    version: 1,
    defaultState: { env: 'prod' },
    maxTotalCostUsd: null,
    maxDurationMs: null,
    maxConcurrentRuns: 1,
    cooldownMs: 0,
    schedule: null,
    createdAt: now,
    updatedAt: now,
    rootNode: {
      id: 'root',
      kind: 'sequence',
      title: 'Root',
      steps: [
        {
          id: 'g1',
          kind: 'gate_step',
          title: 'Approve',
          onFail: 'pause',
          gate: { kind: 'human_approval', title: 'Approve' }
        }
      ]
    },
    ...overrides
  }
}

describe('Pelago v0.1.26 runtime fixes (RT-01..RT-08)', () => {
  it('keeps A2A replay stable across defaultState edits and disabled pipelines, and trims messageId', async () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const def = db.upsertDefinition(makeDef())
    const parsed = parseInboundA2aSendParams(
      {
        message: {
          messageId: '  msg-123  ',
          parts: [{ kind: 'data', data: { skillId: 'pipe-1', query: 'ok' } }]
        }
      },
      {
        tokenId: 'tok-1',
        label: 'Test',
        allowedSkillIds: ['pipe-1'],
        maxRunsPerHour: 10,
        maxCostUsdPerRun: 1,
        enabled: true,
        createdAt: Date.now(),
        lastUsedAt: null
      } as never,
      ['pipe-1'],
      1
    )
    expect(parsed.messageId).toBe('msg-123')

    const { run } = buildInitialPipelineRun({
      def,
      input: {
        pipelineId: def.pipelineId,
        input: { query: 'ok' },
        triggerKind: 'a2a',
        provenance: 'external',
        actsForOwner: false,
        a2aCallerTokenId: 'tok-1',
        a2aMessageId: 'msg-123'
      },
      depth: 0,
      now: Date.now()
    })
    db.createRun(run)

    const updatedDef = db.upsertDefinition({ ...def, defaultState: { env: 'staging' }, enabled: false })
    const replayed = checkA2aReplay(
      run,
      {
        pipelineId: def.pipelineId,
        input: { query: 'ok' },
        triggerKind: 'a2a',
        provenance: 'external',
        actsForOwner: false,
        a2aCallerTokenId: 'tok-1',
        a2aMessageId: 'msg-123'
      },
      updatedDef
    )
    expect(replayed.runId).toBe(run.runId)

    const engine = new PelagoPipelineEngine({
      store: () => inProcessPelagoPipelines(() => db),
      executeAgentStep: async () => { throw new Error('unused') },
      evaluateGate: async () => ({ gateKind: 'human_approval', passed: true, reason: 'ok', evaluatedAt: Date.now() }),
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => {}
    })
    const fromDisabled = await engine.startRun({
      pipelineId: def.pipelineId,
      input: { query: 'ok' },
      triggerKind: 'a2a',
      provenance: 'external',
      actsForOwner: false,
      a2aCallerTokenId: 'tok-1',
      a2aMessageId: 'msg-123'
    })
    expect(fromDisabled.runId).toBe(run.runId)
  })

  it('recovers waiting human_approval rows without pendingGateStepExecId and links a proposal', async () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const def = db.upsertDefinition(makeDef())
    const now = Date.now()
    const { run } = buildInitialPipelineRun({
      def,
      input: {
        pipelineId: def.pipelineId,
        triggerKind: 'owner',
        provenance: 'owner',
        actsForOwner: true
      },
      depth: 0,
      now
    })
    db.createRun({ ...run, status: 'working', startedAt: now })
    db.saveStepExecution({
      stepExecId: 'step-wait-1',
      runId: run.runId,
      nodeId: 'g1',
      nodeTitle: 'Parallel Gate',
      nodeKind: 'gate_step',
      iteration: 1,
      attempt: 1,
      status: 'input-required',
      executionMode: 'gate',
      botId: null,
      modelUsed: null,
      delegationId: null,
      sessionId: null,
      input: null,
      output: null,
      artifactIds: [],
      verification: null,
      gateResult: { gateKind: 'human_approval', passed: false, reason: 'Need sign-off', evaluatedAt: now },
      feedback: null,
      errorMessage: null,
      costUsd: 0,
      startedAt: now,
      finishedAt: null,
      updatedAt: now
    })
    const createProposal = vi.fn(async () => 'prop-recovered')
    const engine = new PelagoPipelineEngine({
      store: () => inProcessPelagoPipelines(() => db),
      executeAgentStep: async () => { throw new Error('unused') },
      evaluateGate: async () => { throw new Error('unused') },
      applySinks: async () => [],
      emitEvent: async () => undefined,
      notifyChanged: () => {},
      createApprovalProposal: createProposal
    })
    const recoveredCount = await engine.recoverInterruptedRuns()
    expect(recoveredCount).toBe(1)
    const recovered = db.getRun(run.runId)!
    expect(recovered.status).toBe('input-required')
    expect(recovered.pausedReason).toBe('human_approval')
    expect(recovered.cursor.pendingGateStepExecId).toBe('step-wait-1')
    expect(recovered.cursor.pendingApprovalProposalId).toBe('prop-recovered')
    expect(db.getStepExecution('step-wait-1')?.status).toBe('input-required')
    expect(createProposal).toHaveBeenCalledOnce()
  })

  it('settles orphaned pending proposals when a run ended failed without explicit rejection decision', async () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const org = PelagoOrgStore.open(':memory:')
    try {
      const def = db.upsertDefinition(makeDef())
      const now = Date.now()
      const { run } = buildInitialPipelineRun({
        def,
        input: { pipelineId: def.pipelineId, triggerKind: 'owner', provenance: 'owner', actsForOwner: true },
        depth: 0,
        now
      })
      db.createRun({ ...run, status: 'failed', errorMessage: 'Sibling branch failed', settledAt: now })
      db.saveStepExecution({
        stepExecId: 'step-fail-1',
        runId: run.runId,
        nodeId: 'g1',
        nodeTitle: 'Gate',
        nodeKind: 'gate_step',
        iteration: 1,
        attempt: 1,
        status: 'failed',
        executionMode: 'gate',
        botId: null,
        modelUsed: null,
        delegationId: null,
        sessionId: null,
        input: null,
        output: null,
        artifactIds: [],
        verification: null,
        gateResult: { gateKind: 'human_approval', passed: false, reason: 'Waiting', evaluatedAt: now },
        feedback: null,
        errorMessage: 'Sibling branch failed',
        costUsd: 0,
        startedAt: now,
        finishedAt: now,
        updatedAt: now
      })
      const prop = org.createProposal({
        action: 'pipeline.gate_approval',
        actorBotId: 'system',
        actorBotName: 'Test',
        targetId: run.runId,
        summary: 'Test',
        payloadJson: JSON.stringify({ runId: run.runId, expectedStepExecId: 'step-fail-1' })
      })
      await reconcilePipelineProposals(inProcessPelagoPipelines(() => db), {
        listPendingPipelineProposals: async () => org.listPendingPipelineProposals(),
        decideProposal: async (id, decision, note) => org.decideProposal(id, decision, note)
      })
      expect(org.getProposal(prop.proposalId)?.status).toBe('rejected')
    } finally {
      org.dispose()
    }
  })

  it('allows late step completion saves under owner_paused and deletes cron slots with definitions', () => {
    const db = PelagoPipelinesStore.open(':memory:')
    stores.push(db)
    const def = db.upsertDefinition(makeDef())
    const now = Date.now()
    const { run } = buildInitialPipelineRun({
      def,
      input: { pipelineId: def.pipelineId, triggerKind: 'owner', provenance: 'owner', actsForOwner: true },
      depth: 0,
      now
    })
    db.createRun({ ...run, status: 'input-required', pausedReason: 'owner_paused' })
    const saved = db.saveStepExecution(
      {
        stepExecId: 'late-step',
        runId: run.runId,
        nodeId: 'n1',
        nodeTitle: 'Step',
        nodeKind: 'agent_step',
        iteration: 1,
        attempt: 1,
        status: 'completed',
        executionMode: 'direct_http',
        botId: null,
        modelUsed: 'm',
        delegationId: null,
        sessionId: null,
        input: null,
        output: { summary: 'ok' },
        artifactIds: [],
        verification: null,
        gateResult: null,
        feedback: null,
        errorMessage: null,
        costUsd: 0.01,
        startedAt: now,
        finishedAt: now,
        updatedAt: now
      },
      true
    )
    expect(saved.status).toBe('completed')

    db.claimCronSlot(def.pipelineId, 123456)
    expect(db.deleteDefinition(def.pipelineId)).toBe(true)
    expect(db.claimCronSlot(def.pipelineId, 123455)).toBe(true)
  })

  it('does not loop every 5s when scheduled admission fails with a permanent validation error', async () => {
    vi.useFakeTimers()
    const now = new Date('2026-12-20T12:01:00Z').getTime()
    vi.setSystemTime(now)
    const startScheduledRun = vi.fn(async () => {
      throw new Error('Pipeline input contains forbidden keys.')
    })
    const scheduler = new PelagoPipelineScheduler({
      listEnabledDefinitions: async () => [
        makeDef({
          updatedAt: now - 120_000,
          schedule: { enabled: true, cron: '* * * * *', catchUpWindowMinutes: 10 }
        })
      ],
      countActiveRuns: async () => 0,
      startScheduledRun,
      now: () => Date.now()
    })
    await scheduler.sync()
    expect(startScheduledRun).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(startScheduledRun).toHaveBeenCalledOnce()
    scheduler.dispose()
  })

  it('handles Windows escaped double quotes and non-quote trailing backslashes in bindSafeShellTemplateEnv', () => {
    const escaped = bindSafeShellTemplateEnv(
      'node -e "console.log(\\"{{payload.x}}\\")"',
      { payload: { x: 'hello' } },
      'win32'
    )
    expect(escaped.command).toBe('node -e "console.log(\\"%PELAGO_ARG_0%\\")"')
    const pathMiddle = bindSafeShellTemplateEnv(
      'type "{{payload.dir}}\\file.txt"',
      { payload: { dir: 'C:\\foo\\' } },
      'win32'
    )
    expect(pathMiddle.envVars.PELAGO_ARG_0).toBe('C:\\foo\\')
    const pathEnd = bindSafeShellTemplateEnv(
      'dir {{payload.dir}}',
      { payload: { dir: 'C:\\foo\\' } },
      'win32'
    )
    expect(pathEnd.envVars.PELAGO_ARG_0).toBe('C:\\foo\\\\')
  })
})
