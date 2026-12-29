import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import { reconcilePipelineProposals } from './pelago-pipeline-history-repair'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { PelagoPipelineScheduler } from './pelago-pipeline-scheduler'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'

const stores: PelagoPipelinesStore[] = []
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const store of stores.splice(0)) {
    store.dispose()
  }
})

function setup(beforeEvaluation?: () => Promise<void>) {
  const db = PelagoPipelinesStore.open(':memory:')
  stores.push(db)
  const store = inProcessPelagoPipelines(() => db)
  const settle = vi.fn(async () => {})
  let clock = Date.now()
  const engine = new PelagoPipelineEngine({
    store: () => store,
    now: () => clock,
    executeAgentStep: async () => {
      throw new Error('Unexpected agent')
    },
    evaluateGate: async () => {
      await beforeEvaluation?.()
      return {
        gateKind: 'human_approval',
        passed: false,
        reason: 'Waiting',
        reasonCode: 'awaiting_approval',
        reasonParams: { title: 'Review' },
        evaluatedAt: clock
      }
    },
    applySinks: async () => [],
    emitEvent: async () => undefined,
    notifyChanged: () => {},
    createApprovalProposal: async () => 'proposal',
    settleApprovalProposal: settle
  })
  const def: PelagoPipelineDefinition = {
    pipelineId: 'approval',
    name: 'Review',
    description: null,
    ownerBotId: null,
    enabled: true,
    version: 1,
    defaultState: {},
    maxTotalCostUsd: null,
    maxDurationMs: null,
    maxConcurrentRuns: 1,
    cooldownMs: 0,
    schedule: null,
    createdAt: clock,
    updatedAt: clock,
    rootNode: {
      kind: 'sequence',
      id: 'root',
      steps: [
        {
          id: 'approve',
          kind: 'gate_step',
          title: 'Review',
          onFail: 'pause',
          gate: { kind: 'human_approval', title: 'Please review', timeoutMs: 60000 }
        }
      ]
    }
  }
  db.upsertDefinition(def)
  const start = () =>
    engine.startRun({
      pipelineId: def.pipelineId,
      triggerKind: 'owner',
      provenance: 'owner',
      actsForOwner: true
    })
  const pending = async () => {
    const { runId } = await start()
    await engine.waitForRun(runId)
    const run = db.getRun(runId)!
    expect(run.pausedReason).toBe('human_approval')
    return run
  }
  return {
    engine,
    db,
    start,
    pending,
    settle,
    advance: () => {
      clock += 60001
    }
  }
}

describe('SOP state consistency after interruption', () => {
  it('reuses the original authenticated A2A run even during admission and after settlement', async () => {
    const { engine, db } = setup()
    const request = {
      pipelineId: 'approval', triggerKind: 'a2a', provenance: 'external',
      actsForOwner: false, a2aCallerTokenId: 'client1', a2aMessageId: 'message1',
      input: { a: 1, b: 2 }
    } as const
    const [first, second] = await Promise.all([engine.startRun(request), engine.startRun(request)])
    expect(second.runId).toBe(first.runId)
    await engine.waitForRun(first.runId)
    await engine.cancelRun(first.runId)
    const replay = await engine.startRun({ ...request, input: { b: 2, a: 1 } })
    expect(replay.runId).toBe(first.runId)
    expect(replay.status).toBe(db.getRun(first.runId)?.status)
    await expect(engine.startRun({ ...request, input: { a: 9 } })).rejects.toThrow('messageId')
    const other = await engine.startRun({ ...request, a2aCallerTokenId: 'client2' })
    expect(other.runId).not.toBe(first.runId)
    await engine.waitForRun(other.runId)
  })

  it('rolls back an interrupted legacy repair, then repairs once without rewriting the audit log', async () => {
    const { db, pending } = setup()
    const run = await pending()
    const step = db.listStepExecutions(run.runId)[0]!
    const directory = mkdtempSync(join(tmpdir(), 'pelago-legacy-'))
    const path = join(directory, 'pipelines.sqlite')
    try {
      const seed = PelagoPipelinesStore.open(path)
      seed.createRun({ ...run, status: 'canceled', errorMessage: 'Canceled', settledAt: run.updatedAt })
      seed.saveStepExecution(step)
      for (const event of db.listTrajectory(run.runId)) {
        seed.appendTrajectory(event)
      }
      const gate = { ...step.gateResult!, decision: 'approved' as const, passed: true, reason: 'Approved' }
      seed.saveStepExecution({ ...step, stepExecId: 'old', status: 'completed', gateResult: gate })
      seed.saveStepExecution({
        ...step, stepExecId: 'capture', status: 'completed',
        gateResult: { ...gate, capturedJson: { passed: false } },
        output: { passed: false }
      })
      seed.dispose()
      const raw = new DatabaseSync(path)
      raw.exec(`PRAGMA user_version = 0; DELETE FROM pipeline_data_migrations;
        CREATE TRIGGER fail_repair BEFORE INSERT ON pipeline_data_migrations
        BEGIN SELECT RAISE(ABORT, 'simulated full disk'); END;`)
      try {
        expect(() => PelagoPipelinesStore.open(path)).toThrow('simulated full disk')
        expect(raw.prepare('SELECT status FROM pipeline_step_executions WHERE step_exec_id=?')
          .get(step.stepExecId)?.status).toBe('input-required')
        expect(raw.prepare('SELECT count(*) n FROM pipeline_data_migrations').get()?.n).toBe(0)
        raw.exec('DROP TRIGGER fail_repair')
      } finally {
        raw.close()
      }
      for (let i = 0; i < 2; i++) {
        const repaired = PelagoPipelinesStore.open(path)
        try {
          expect(repaired.getStepExecution(step.stepExecId)?.status).toBe('canceled')
          expect(repaired.getRun(run.runId)?.cursor.pendingGateStepExecId).toBeNull()
          expect(repaired.getStepExecution('old')?.gateResult?.reasonCode).toBeUndefined()
          expect(repaired.getStepExecution('old')?.output).toMatchObject({ passed: true, reason: 'Approved' })
          expect(repaired.getStepExecution('capture')?.output).toEqual({ passed: false })
          expect(repaired.listTrajectory(run.runId)).toEqual(db.listTrajectory(run.runId))
        } finally {
          repaired.dispose()
        }
      }
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('repairs only pending proposals tied to the same decided run and step after a crash', async () => {
    const { db, engine, pending } = setup()
    const run = await pending()
    const stepId = run.cursor.pendingGateStepExecId
    const org = PelagoOrgStore.open(':memory:')
    try {
      const proposal = (id: string) => org.createProposal({
        action: 'pipeline.gate_approval', actorBotId: 'system', actorBotName: 'Test',
        targetId: id, summary: 'Test', payloadJson: JSON.stringify({ runId: id, expectedStepExecId: stepId })
      })
      const valid = proposal(run.runId)
      const wrong = proposal('another-run')
      const decideProposal = vi.fn(async (id: string, decision: 'approved' | 'rejected') =>
        org.decideProposal(id, decision))
      const recover = () => reconcilePipelineProposals(inProcessPelagoPipelines(() => db), {
        listPendingPipelineProposals: async () => org.listPendingPipelineProposals(), decideProposal
      })
      await recover()
      expect(decideProposal).not.toHaveBeenCalled()
      await engine.decideGate(run.runId, 'approved')
      await engine.waitForRun(run.runId)
      await recover()
      await recover()
      expect(decideProposal).toHaveBeenCalledOnce()
      expect(org.getProposal(valid.proposalId)?.status).toBe('approved')
      expect(org.getProposal(wrong.proposalId)?.status).toBe('pending')
    } finally {
      org.dispose()
    }
  })

  it('commits the due minute with the scheduled run even when the JSON checkpoint is lost', async () => {
    const { db, engine } = setup()
    const def = db.getDefinition('approval')!
    const slot = Math.floor(Date.now() / 60_000)
    vi.spyOn(db, 'appendTrajectory').mockImplementationOnce(() => { throw new Error('disk full') })
    await expect(engine.startScheduledRun(def, slot)).rejects.toThrow('disk full')
    expect(db.listRuns()).toHaveLength(0)
    const run = await engine.startScheduledRun(def, slot)
    await engine.waitForRun(run!.runId)
    expect(await engine.startScheduledRun(def, slot)).toBeNull()
    expect(await engine.startScheduledRun(def, slot - 1)).toBeNull()
    expect(db.listRuns()).toHaveLength(1)
    expect(db.listTrajectory(run!.runId).filter((e) => e.kind === 'run_started')).toHaveLength(1)
    expect(db.claimCronSlot('approval', slot + 1)).toBe(true)
    expect(await engine.startScheduledRun(def, slot + 1)).toBeNull()
    const later = await engine.startScheduledRun(def, slot + 2)
    await engine.waitForRun(later!.runId)
    expect(db.listRuns()).toHaveLength(2)
  })

  it('does not report completion without a terminal audit record', async () => {
    const { engine, pending, db } = setup()
    const run = await pending()
    const append = db.appendTrajectory.bind(db)
    let fail = true
    vi.spyOn(db, 'appendTrajectory').mockImplementation((event) => {
      if (fail && event.kind === 'run_settled') {
        fail = false
        throw new Error('checkpoint failed')
      }
      return append(event)
    })
    await engine.decideGate(run.runId, 'approved')
    const failed = await engine.waitForRun(run.runId)
    expect(failed).toMatchObject({ status: 'failed', errorMessage: 'checkpoint failed' })
    expect(db.listTrajectory(run.runId).at(-1)?.data?.status).toBe('failed')
    await engine.resumeRun(run.runId)
    expect((await engine.waitForRun(run.runId))?.status).toBe('completed')
    expect(db.listStepExecutions(run.runId)).toHaveLength(1)
  })
  it('ignores a late gate result after cancel and skips live work on recovery', async () => {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const { engine, db, start } = setup(async () => {
      entered.resolve()
      await release.promise
    })
    const run = await start()
    await entered.promise
    try {
      expect(await engine.recoverInterruptedRuns()).toBe(0)
      await engine.cancelRun(run.runId)
    } finally {
      release.resolve()
    }
    await engine.waitForRun(run.runId)
    expect(db.listStepExecutions(run.runId)).toEqual([])
    expect(db.listTrajectory(run.runId).at(-1)?.kind).toBe('run_settled')
  })
  it('cancels the pending step and clears its approval reference exactly once', async () => {
    const { engine, db, pending, settle } = setup()
    const { runId } = await pending()
    await engine.cancelRun(runId, 'Withdrawn')
    await engine.cancelRun(runId)
    expect(db.listStepExecutions(runId)[0]).toMatchObject({
      status: 'canceled',
      errorMessage: 'Withdrawn',
      finishedAt: expect.any(Number)
    })
    expect(db.getRun(runId)?.cursor).toMatchObject({
      pendingApprovalProposalId: null,
      pendingGateStepExecId: null,
      pendingApprovalTimeoutAt: null,
      pendingGateNodeId: null
    })
    expect(settle).toHaveBeenCalledTimes(1)
    expect(db.listTrajectory(runId).filter((e) => e.kind === 'run_settled')).toHaveLength(1)
  })

  it('keeps a gate pending on admission failure and allows a later approval', async () => {
    const { db, engine, pending, settle } = setup()
    const run = await pending()
    db.createRun({ ...run, runId: 'other', status: 'working', pausedReason: null })
    await expect(engine.decideGate(run.runId, 'approved')).rejects.toThrow(/maxConcurrentRuns/)
    expect(db.listStepExecutions(run.runId)[0]?.status).toBe('input-required')
    expect(settle).not.toHaveBeenCalled()
    db.updateRunState('other', ['working'], { status: 'completed' })
    await engine.decideGate(run.runId, 'approved')
    expect((await engine.waitForRun(run.runId))?.status).toBe('completed')
    expect(db.listStepExecutions(run.runId)[0]).toMatchObject({
      status: 'completed',
      output: { passed: true },
      gateResult: { passed: true, decision: 'approved' },
      errorMessage: null
    })
    expect(db.listStepExecutions(run.runId)[0]?.gateResult?.reasonCode).toBeUndefined()
  })

  it.each(['approved', 'rejected', 'expired', 'canceled'] as const)(
    'rolls back a %s transition if writing the audit record fails',
    async (decision) => {
      const { db, engine, pending, settle, advance } = setup()
      const run = await pending()
      const steps = db.listStepExecutions(run.runId)
      vi.spyOn(db, 'appendTrajectory').mockImplementationOnce(() => {
        throw new Error('disk full')
      })
      if (decision === 'expired') {
        advance()
      }
      const apply = () =>
        decision === 'expired'
          ? engine.expireTimedOutApprovals()
          : decision === 'canceled'
            ? engine.cancelRun(run.runId)
            : engine.decideGate(run.runId, decision)
      await expect(apply()).rejects.toThrow('disk full')
      expect(db.getRun(run.runId)).toEqual(run)
      expect(db.listStepExecutions(run.runId)).toEqual(steps)
      expect(settle).not.toHaveBeenCalled()
      await apply()
      await engine.waitForRun(run.runId)
      expect(settle).toHaveBeenCalledOnce()
    }
  )

  it('does not leave a submitted run or consume a slot when the first write fails', async () => {
    const { db, start, pending } = setup()
    vi.spyOn(db, 'appendTrajectory').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    await expect(start()).rejects.toThrow('disk full')
    expect(db.listRuns()).toEqual([])
    await pending()
  })

  it('restores a checkpoint interrupted between writing the gate and pausing the run', async () => {
    const { db, engine, pending, advance } = setup()
    const run = await pending()
    db.updateRunState(run.runId, ['input-required'], { status: 'working', pausedReason: null })
    expect(await engine.recoverInterruptedRuns()).toBe(1)
    expect(db.getRun(run.runId)?.pausedReason).toBe('human_approval')
    expect(await engine.recoverInterruptedRuns()).toBe(0)
    advance()
    expect((await engine.expireTimedOutApprovals()).expiredCount).toBe(1)
    expect(db.listStepExecutions(run.runId)[0]).toMatchObject({
      status: 'failed',
      output: { passed: false, reason: expect.stringMatching(/timed out/) }
    })
  })

  it('leaves interrupted work recoverable when recovery itself is interrupted', async () => {
    const { db, engine, pending } = setup()
    const run = await pending()
    const step = db.listStepExecutions(run.runId)[0]!
    db.saveStepExecution({ ...step, status: 'working', gateResult: null })
    db.updateRunState(run.runId, ['input-required'], {
      status: 'working',
      pausedReason: null,
      cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 1 }
    })
    vi.spyOn(db, 'appendTrajectory').mockImplementationOnce(() => {
      throw new Error('disk full')
    })
    await expect(engine.recoverInterruptedRuns()).rejects.toThrow('disk full')
    expect(db.getRun(run.runId)?.status).toBe('working')
    expect(db.getStepExecution(step.stepExecId)?.status).toBe('working')
    expect(await engine.recoverInterruptedRuns()).toBe(1)
    expect(db.getRun(run.runId)?.pausedReason).toBe('interrupted')
    expect(db.getStepExecution(step.stepExecId)?.status).toBe('failed')
    expect(await engine.recoverInterruptedRuns()).toBe(0)
  })

  it.each(['definitions', 'deadlines'])(
    'retries %s failures even without a cron job, then goes idle',
    async (failure) => {
      vi.useFakeTimers()
      const list = vi.fn(async () => [])
      const check = vi.fn(async () => ({ expiredCount: 0, nextTimeoutAt: null }))
      if (failure === 'definitions') {
        list.mockRejectedValueOnce(new Error('busy'))
      } else {
        check.mockRejectedValueOnce(new Error('busy'))
      }
      const scheduler = new PelagoPipelineScheduler({
        listEnabledDefinitions: list,
        checkApprovalTimeouts: check,
        countActiveRuns: async () => 0,
        startScheduledRun: async () => undefined
      })
      try {
        await scheduler.sync()
        expect(scheduler.hasActiveTimer).toBe(true)
        await vi.advanceTimersByTimeAsync(60000)
        expect(list).toHaveBeenCalledTimes(2)
        expect(check).toHaveBeenCalledTimes(failure === 'deadlines' ? 2 : 1)
        expect(scheduler.hasActiveTimer).toBe(false)
      } finally {
        scheduler.dispose()
      }
    }
  )
})
