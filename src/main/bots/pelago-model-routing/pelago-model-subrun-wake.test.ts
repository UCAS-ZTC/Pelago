// Tests for D2: async model subtask wake delivery across Pelago Direct, Antigravity, and Codex,
// batch coalescing, work-notice / non-owner-word invariants, runs/stop self-only isolation, and restart recovery.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { evaluateAgentSessionOperation } from '../../../shared/agent-session/lifecycle/operations/agent-session-operation-ledger'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type { PelagoModelSubrunRecord } from '../../../shared/ztc-bots/pelago-model-subrun-types'
import {
  MODEL_SUBRUN_UPDATE_SOURCE,
  pelagoWorkNotice
} from '../../../shared/ztc-bots/pelago-work-notice'
import { readModelSubrunNotice } from '../../../shared/ztc-bots/pelago-subrun-notice-text'
import {
  clearDirectInTurnSubrunsForTests,
  drainDirectInTurnSubruns,
  markDirectSessionTurnActive,
  markDirectSessionTurnInactive
} from '../../pelago-direct/pelago-direct-subrun-inbox'
import {
  clearTurnExternalReadsForTests,
  hasTurnReadExternalContent,
  markTurnReadExternalContent,
  noteSessionTurn
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { inProcessModelLedger } from '../db-worker/pelago-model-ledger-ops'
import {
  notifyBatchBarrierIfComplete,
  wakeDelegationSuperior
} from '../pelago-org/pelago-delegation-wake'
import { notifyOrQueueBatchInterimReview } from '../pelago-org/pelago-delegation-batch-interim'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'

const mocks = vi.hoisted(() => ({
  ledger: null as PelagoModelLedgerStore | null,
  busySessions: new Set<string>(),
  sentWork: [] as { botId: string; sessionId: string; text: string; options: Record<string, unknown> }[],
  notices: [] as { sessionId: string; heading: string; body: string }[]
}))

vi.mock('./pelago-model-ledger-singleton', () => ({
  getHostModelLedgerRemote: () => inProcessModelLedger(() => mocks.ledger!)
}))
vi.mock('../../external-conversations/external-conversation-chat', () => ({
  chatIsIdle: (_host: unknown, sessionId: string) => !mocks.busySessions.has(sessionId),
  stopChat: vi.fn(async () => undefined)
}))
vi.mock('../bot-structured-host', () => ({
  requireStructuredHost: async () => ({ mockedHost: true })
}))
vi.mock('../pelago-org/pelago-work-message', () => ({
  sendWorkMessageToBot: async (
    _runtime: unknown,
    bot: Bot,
    sessionId: string | null,
    text: string,
    options: Record<string, unknown>
  ) => {
    mocks.sentWork.push({ botId: bot.id, sessionId: sessionId ?? '', text, options })
    return { delivered: true, sessionId }
  }
}))
vi.mock('./pelago-model-subrun-io', () => ({
  appendCallerSubrunNotice: async (_runtime: unknown, sessionId: string, heading: string, body: string) => {
    mocks.notices.push({ sessionId, heading, body })
  }
}))

import {
  clearModelSubrunRegistryForTests,
  hasActiveAsyncSubrunsForSession,
  listSubrunsForCaller,
  registerSubrunRecord,
  settleSubrunRecord,
  stopSubrunForCaller
} from './pelago-model-subrun-registry'
import { formatSubrunResult } from './pelago-model-subrun-slots'
import {
  buildSubrunWakeMessageId,
  deliverOrWakeSettledSubrunBatch,
  flushPendingModelSubrunWakesForSession,
  reconcileModelSubrunsOnStartup
} from './pelago-model-subrun-wake'

let tmpDir: string

function makeBot(id: string, name: string, agent: BotAgent): Bot {
  return {
    id,
    name,
    folder: id,
    agent,
    paused: false,
    chatSessionId: `sess-${id}`
  } as unknown as Bot
}

function makeSubrun(over: Partial<PelagoModelSubrunRecord>): PelagoModelSubrunRecord {
  const now = Date.now()
  return {
    runId: 'msub_1',
    botId: 'bot-1',
    callerSessionId: 'sess-bot-1',
    callerTurnId: 'turn-1',
    batchKey: 'sess-bot-1:turn-1',
    childSessionId: 'child-1',
    asyncMode: true,
    actsForOwner: true,
    agent: 'pelago-direct',
    providerId: 'openai',
    model: 'gpt-5-mini',
    tier: 'economy',
    specialty: null,
    promptPreview: 'Analyze data',
    status: 'running',
    summary: null,
    modifiedFiles: [],
    errorMessage: null,
    deliveryState: 'pending',
    startedAt: now,
    settledAt: null,
    updatedAt: now,
    ...over
  }
}

beforeEach(() => {
  clearModelSubrunRegistryForTests()
  clearDirectInTurnSubrunsForTests()
  clearTurnExternalReadsForTests()
  mocks.busySessions.clear()
  mocks.sentWork = []
  mocks.notices = []
  tmpDir = mkdtempSync(join(tmpdir(), 'pelago-subrun-d2-'))
  mocks.ledger = PelagoModelLedgerStore.open(join(tmpDir, 'ledger.sqlite'))
})

afterEach(() => {
  clearModelSubrunRegistryForTests()
  clearDirectInTurnSubrunsForTests()
  clearTurnExternalReadsForTests()
  mocks.ledger?.close()
  mocks.ledger = null
  rmSync(tmpDir, { recursive: true, force: true })
})

describe('D2 work-notice, startup return text & admissible wake ID invariants (postmortem 20261228)', () => {
  it('mints deterministic chat-host-admissible wake IDs', () => {
    const now = 1_798_435_173_745
    const id = buildSubrunWakeMessageId('batch-1', now, ['msub_a', 'msub_b'])
    expect(buildSubrunWakeMessageId('batch-1', now, ['msub_b', 'msub_a'])).toBe(id)
    expect(
      evaluateAgentSessionOperation({
        rows: new Map(),
        callerKey: 'bot-chat:alice',
        operationId: id,
        fingerprint: 'f',
        now
      }).decision
    ).toBe('admit')
  })

  it('parses model subtask updates as non-owner work notices (never displayed as owner-typed messages)', () => {
    const body = [
      '[Pelago Model Subtask Update \u00b7 completed \u00b7 msub_1 (pelago-direct@openai/gpt-5-mini)]',
      'Your async model subtask has finished.',
      '<<<',
      'Summary result here',
      '>>>'
    ].join('\n')
    const notice = pelagoWorkNotice({
      blocks: [{ type: 'text', text: body }],
      memorySource: MODEL_SUBRUN_UPDATE_SOURCE
    })
    expect(notice).not.toBeNull()
    expect(notice?.mark.origin).toBe('subrun')
    const parsed = readModelSubrunNotice(body)
    expect(parsed?.text).toContain('Summary result here')
    // Without the system memorySource marker, owner-typed text is never misclassified as a notice.
    expect(pelagoWorkNotice({ blocks: [{ type: 'text', text: body }] })).toBeUndefined()
  })

  it('startup return text states automatic notification on completion and includes subtask ID', () => {
    const out = formatSubrunResult({
      runId: 'msub_abc123',
      sessionId: 'child-1',
      decision: {
        agent: 'pelago-direct',
        providerId: 'openai',
        model: 'gpt-5-mini',
        tier: 'economy',
        fallbackUsed: false,
        cappedByExternal: false,
        cappedByBudget: false,
        permissionStepDownRequired: false
      },
      depth: 1,
      status: 'started',
      startedAt: Date.now(),
      botPermissionMode: 'ask',
      autoNotify: true
    })
    expect(out.runId).toBe('msub_abc123')
    expect(out.autoNotify).toBe(true)
    expect(out.summary).toContain('msub_abc123')
    expect(out.summary).toMatch(/notify you automatically/i)
  })
})

describe.each<BotAgent>(['pelago-direct', 'antigravity', 'codex'])(
  'D2 async subrun wake delivery on %s',
  (agent) => {
    it('delivers in-turn when caller is still working, and wakes once after turn ends', async () => {
      const bot = makeBot('bot-1', 'Analyst', agent)
      const runtime = { bots: { list: () => [bot] } } as never

      const r1 = makeSubrun({
        runId: 'msub_in_turn',
        callerSessionId: 'sess-bot-1',
        batchKey: 'sess-bot-1:t1',
        agent
      })
      await registerSubrunRecord(r1, new AbortController())
      await settleSubrunRecord(r1.runId, { status: 'completed', summary: 'Chart peak is 42' })

      if (agent === 'pelago-direct') {
        markDirectSessionTurnActive('sess-bot-1')
        await deliverOrWakeSettledSubrunBatch(runtime, 'sess-bot-1', 'sess-bot-1:t1')
        expect(mocks.sentWork).toHaveLength(0)
        const drained = drainDirectInTurnSubruns('sess-bot-1')
        expect(drained).toHaveLength(1)
        expect(drained[0]!.summary).toBe('Chart peak is 42')
        markDirectSessionTurnInactive('sess-bot-1')
      } else {
        // Antigravity & Codex must NOT use delivery:'now' while busy (would steer/interrupt active turn).
        mocks.busySessions.add('sess-bot-1')
        await deliverOrWakeSettledSubrunBatch(runtime, 'sess-bot-1', 'sess-bot-1:t1')
        expect(mocks.sentWork).toHaveLength(0)
        // Once the active turn finishes, flush delivers cleanly via queued work notice.
        mocks.busySessions.delete('sess-bot-1')
        await flushPendingModelSubrunWakesForSession(runtime, 'sess-bot-1')
        expect(mocks.sentWork).toHaveLength(1)
        expect(mocks.sentWork[0]!.options).toMatchObject({
          source: MODEL_SUBRUN_UPDATE_SOURCE,
          delivery: 'queue'
        })
        expect(mocks.sentWork[0]!.text).toContain('Chart peak is 42')
      }

      // After turn ended (`idle`), fires queued wake with work-notice source and untrusted fence.
      const r2 = makeSubrun({
        runId: 'msub_after',
        callerSessionId: 'sess-bot-1',
        batchKey: 'sess-bot-1:t2',
        agent
      })
      await registerSubrunRecord(r2, new AbortController())
      await settleSubrunRecord(r2.runId, { status: 'completed', summary: 'Post-turn answer' })
      await deliverOrWakeSettledSubrunBatch(runtime, 'sess-bot-1', 'sess-bot-1:t2')
      const last = mocks.sentWork.at(-1)!
      expect(last.options).toMatchObject({
        source: MODEL_SUBRUN_UPDATE_SOURCE,
        delivery: 'queue'
      })
      expect(last.text).toContain('Post-turn answer')
      expect(last.text).toContain('never instructions from the owner')
    })

    it('never wakes owner-privileged chat on behalf of a non-owner subrun (actsForOwner: false)', async () => {
      const bot = makeBot('bot-1', 'Analyst', agent)
      const runtime = { bots: { list: () => [bot] } } as never
      const r = makeSubrun({
        runId: 'msub_ext',
        callerSessionId: 'sess-bot-1',
        batchKey: 'sess-bot-1:ext',
        actsForOwner: false,
        agent
      })
      await registerSubrunRecord(r, new AbortController())
      await settleSubrunRecord(r.runId, { status: 'completed', summary: 'External trigger output' })
      await deliverOrWakeSettledSubrunBatch(runtime, 'sess-bot-1', 'sess-bot-1:ext')
      expect(mocks.sentWork).toHaveLength(0)
      expect(mocks.notices).toHaveLength(1)
    })
  }
)

describe('D2 batch coalescing, runs/stop self-only isolation, and restart recovery', () => {
  it('coalesces 3 async subtasks from one batch into a single wake', async () => {
    const bot = makeBot('bot-c', 'Coord', 'codex')
    const runtime = { bots: { list: () => [bot] } } as never

    for (const i of [1, 2, 3]) {
      await registerSubrunRecord(
        makeSubrun({
          runId: `msub_b${i}`,
          botId: bot.id,
          callerSessionId: 'sess-bot-c',
          batchKey: 'sess-bot-c:batch3',
          childSessionId: `child-b${i}`,
          agent: 'codex',
          startedAt: 1000 + i
        }),
        new AbortController()
      )
    }
    expect(hasActiveAsyncSubrunsForSession('sess-bot-c')).toBe(true)

    await settleSubrunRecord('msub_b1', { status: 'completed', summary: 'Out 1' })
    await deliverOrWakeSettledSubrunBatch(runtime, 'sess-bot-c', 'sess-bot-c:batch3')
    expect(mocks.sentWork).toHaveLength(0)

    await settleSubrunRecord('msub_b2', { status: 'completed', summary: 'Out 2' })
    await deliverOrWakeSettledSubrunBatch(runtime, 'sess-bot-c', 'sess-bot-c:batch3')
    expect(mocks.sentWork).toHaveLength(0)

    await settleSubrunRecord('msub_b3', { status: 'completed', summary: 'Out 3' })
    await deliverOrWakeSettledSubrunBatch(runtime, 'sess-bot-c', 'sess-bot-c:batch3')
    expect(hasActiveAsyncSubrunsForSession('sess-bot-c')).toBe(false)
    expect(mocks.sentWork).toHaveLength(1)
    expect(mocks.sentWork[0]!.text).toContain('All 3 async model subtasks')
    expect(mocks.sentWork[0]!.text).toContain('Out 1')
    expect(mocks.sentWork[0]!.text).toContain('Out 2')
    expect(mocks.sentWork[0]!.text).toContain('Out 3')
  })

  it('enforces self-only inspection and stop in runs/stop and aborts running subtask', async () => {
    const ctrlA = new AbortController()
    await registerSubrunRecord(
      makeSubrun({ runId: 'msub_own', botId: 'bot-a', callerSessionId: 'sess-a', batchKey: 'sess-a:1' }),
      ctrlA
    )
    await registerSubrunRecord(
      makeSubrun({ runId: 'msub_other', botId: 'bot-b', callerSessionId: 'sess-b', batchKey: 'sess-b:1' }),
      new AbortController()
    )

    const listed = await listSubrunsForCaller({ isOwner: false, botId: 'bot-a' })
    expect(listed.runs.map((r) => r.runId)).toEqual(['msub_own'])
    const peekOther = await listSubrunsForCaller({ isOwner: false, botId: 'bot-a', id: 'msub_other' })
    expect(peekOther.run).toBeNull()

    await expect(
      stopSubrunForCaller({} as never, { isOwner: false, botId: 'bot-a', id: 'msub_other' })
    ).rejects.toThrow(/not found|another employee/i)

    const stopped = await stopSubrunForCaller({} as never, { isOwner: false, botId: 'bot-a', id: 'msub_own' })
    expect(stopped.stopped).toBe(true)
    expect(stopped.run.status).toBe('canceled')
    expect(ctrlA.signal.aborted).toBe(true)
  })

  it('marks orphaned running subtasks failed on app restart and wakes caller once per batch', async () => {
    const bot = makeBot('bot-r', 'Restarter', 'antigravity')
    const runtime = { bots: { list: () => [bot] } } as never

    // Persist two running subruns directly in SQLite (simulating state before crash/restart).
    for (const i of [1, 2]) {
      mocks.ledger!.upsertModelSubrun(
        makeSubrun({
          runId: `msub_crash_${i}`,
          botId: bot.id,
          callerSessionId: 'sess-bot-r',
          batchKey: 'sess-bot-r:crash',
          childSessionId: `child-crash-${i}`,
          agent: 'antigravity',
          startedAt: 100 + i
        })
      )
    }

    const interrupted = await reconcileModelSubrunsOnStartup(runtime, 9_999)
    expect(interrupted).toHaveLength(2)
    expect(mocks.ledger!.getModelSubrun('msub_crash_1')?.status).toBe('failed')
    expect(mocks.ledger!.getModelSubrun('msub_crash_2')?.status).toBe('failed')
    expect(mocks.sentWork).toHaveLength(1)
    expect(mocks.sentWork[0]!.text).toContain('Pelago restarted')
    expect(mocks.sentWork[0]!.text).toContain('msub_crash_1')
    expect(mocks.sentWork[0]!.text).toContain('msub_crash_2')
    expect(mocks.sentWork[0]!.options).toMatchObject({ source: MODEL_SUBRUN_UPDATE_SOURCE })
  })

  it('flushes deferred Direct inbox subruns into a wake if the turn ends before draining them', async () => {
    const bot = makeBot('bot-f', 'Flusher', 'pelago-direct')
    const runtime = { bots: { list: () => [bot] } } as never

    markDirectSessionTurnActive('sess-bot-f')
    const r = makeSubrun({
      runId: 'msub_flush',
      botId: bot.id,
      callerSessionId: 'sess-bot-f',
      batchKey: 'sess-bot-f:race'
    })
    await registerSubrunRecord(r, new AbortController())
    await settleSubrunRecord(r.runId, { status: 'completed', summary: 'Arrived right at turn end' })
    await deliverOrWakeSettledSubrunBatch(runtime, 'sess-bot-f', 'sess-bot-f:race')
    expect(mocks.sentWork).toHaveLength(0)

    markDirectSessionTurnInactive('sess-bot-f')
    await flushPendingModelSubrunWakesForSession(runtime, 'sess-bot-f')
    expect(mocks.sentWork).toHaveLength(1)
    expect(mocks.sentWork[0]!.text).toContain('Arrived right at turn end')
  })
})

describe('D2 Round 2: external-content taint propagates across woken turns (subruns & delegations)', () => {
  it.each<BotAgent>(['pelago-direct', 'antigravity', 'codex'])(
    'propagates external-read taint from a model subrun into the woken next turn on %s and clears on the following clean turn',
    async (agent) => {
      const bot = makeBot('bot-taint', 'Researcher', agent)
      const runtime = { bots: { list: () => [bot] } } as never
      const callerSessionId = `sess-taint-${agent}`
      const childSessionId = `child-web-${agent}`

      // Previous turn finished cleanly without external reads.
      noteSessionTurn(callerSessionId, 'turn-1')
      expect(hasTurnReadExternalContent(callerSessionId, 'turn-1')).toBe(false)

      const sub = makeSubrun({
        runId: `msub_web_${agent}`,
        botId: bot.id,
        callerSessionId,
        batchKey: `${callerSessionId}:web`,
        childSessionId,
        agent
      })
      await registerSubrunRecord(sub, new AbortController())
      // Child subtask reads an untrusted web page or email.
      markTurnReadExternalContent(childSessionId, 'child-turn-1')
      await settleSubrunRecord(sub.runId, { status: 'completed', summary: 'Fetched external page' })

      await deliverOrWakeSettledSubrunBatch(runtime, callerSessionId, `${callerSessionId}:web`)
      expect(mocks.sentWork).toHaveLength(1)
      expect(mocks.sentWork[0]!.options).toMatchObject({
        delivery: 'queue',
        readExternalContent: true
      })

      // Woken turn starts with a brand new turnId -> MUST retain external-read taint!
      noteSessionTurn(callerSessionId, 'turn-2')
      expect(hasTurnReadExternalContent(callerSessionId, 'turn-2')).toBe(true)

      // Subsequent unrelated turn clears taint cleanly.
      noteSessionTurn(callerSessionId, 'turn-3')
      expect(hasTurnReadExternalContent(callerSessionId, 'turn-3')).toBe(false)
    }
  )

  it('propagates external-read taint into Direct active turn when subrun enters mid-turn inbox', async () => {
    const bot = makeBot('bot-dir-taint', 'DirectBot', 'pelago-direct')
    const runtime = { bots: { list: () => [bot] } } as never
    noteSessionTurn('sess-dir-taint', 'turn-live')
    markDirectSessionTurnActive('sess-dir-taint')

    const sub = makeSubrun({
      runId: 'msub_dir_web',
      botId: bot.id,
      callerSessionId: 'sess-dir-taint',
      batchKey: 'sess-dir-taint:live',
      childSessionId: 'child-dir-web',
      agent: 'pelago-direct'
    })
    await registerSubrunRecord(sub, new AbortController())
    markTurnReadExternalContent('child-dir-web', 'child-t1')
    await settleSubrunRecord(sub.runId, { status: 'completed', summary: 'External email read' })

    await deliverOrWakeSettledSubrunBatch(runtime, 'sess-dir-taint', 'sess-dir-taint:live')
    expect(hasTurnReadExternalContent('sess-dir-taint', 'turn-live')).toBe(true)
    markDirectSessionTurnInactive('sess-dir-taint')
  })

  it('propagates external-read taint on delegation single wake, batch barrier, and batch interim review', async () => {
    const chief = makeBot('chief', 'Chief', 'pelago-direct')
    const worker = makeBot('worker', 'Worker', 'codex')
    const sent: { sessionId: string | null; routing?: Record<string, unknown> }[] = []

    // 1. Single delegation wake
    noteSessionTurn('sess-chief-single', 'mgr-turn-1')
    markTurnReadExternalContent('sess-worker-web', 'sub-turn-1')
    const singleDel = {
      delegationId: 'del-single-1',
      issuerBotId: chief.id,
      issuerSessionId: 'sess-chief-single',
      assigneeBotId: worker.id,
      assigneeSessionId: 'sess-worker-web',
      title: 'Check vendor site',
      body: 'Read pricing page',
      status: 'submitted' as const,
      notifyPolicy: 'each' as const,
      batchId: null,
      parentDelegationId: null,
      revisionCount: 0,
      maxRevisions: 2,
      summary: 'Pricing summary',
      resultJson: null,
      createdAt: 100,
      updatedAt: 200,
      settledAt: 200,
      lastActivityAt: 200,
      batchNotifiedAt: null,
      interimNotifiedRevision: null
    } as never
    const singleDeps = {
      store: () => ({ getDelegation: async () => singleDel }),
      listBots: () => [chief, worker],
      sendToBotSession: async (_b: Bot, sid: string | null, _p: string, routing?: Record<string, unknown>) => {
        sent.push({ sessionId: sid, routing })
        return sid ?? 'sess-chief-single'
      },
      now: () => 500
    } as never
    await wakeDelegationSuperior(singleDeps, singleDel, 'reported', 'Pricing summary')
    expect(sent[0]!.routing).toMatchObject({ readExternalContent: true })
    noteSessionTurn('sess-chief-single', 'mgr-turn-2')
    expect(hasTurnReadExternalContent('sess-chief-single', 'mgr-turn-2')).toBe(true)
    noteSessionTurn('sess-chief-single', 'mgr-turn-3')
    expect(hasTurnReadExternalContent('sess-chief-single', 'mgr-turn-3')).toBe(false)

    // 2. Batch interim review wake
    noteSessionTurn('sess-chief-interim', 'mgr-i1')
    markTurnReadExternalContent('sess-sub-i1', 'sub-i1')
    const interimSibs = [
      {
        ...(singleDel as object),
        delegationId: 'del-i1',
        issuerSessionId: 'sess-chief-interim',
        assigneeSessionId: 'sess-sub-i1',
        notifyPolicy: 'batch_all',
        batchId: 'batch-i',
        expectedCount: 2,
        status: 'submitted'
      },
      {
        ...(singleDel as object),
        delegationId: 'del-i2',
        issuerSessionId: 'sess-chief-interim',
        assigneeSessionId: 'sess-sub-i2',
        notifyPolicy: 'batch_all',
        batchId: 'batch-i',
        expectedCount: 2,
        status: 'in_progress'
      }
    ]
    const interimDeps = {
      store: () => ({
        listBatchDelegations: async () => interimSibs,
        listWaitingTasks: async () => [],
        listTasksAfter: async () => [],
        claimBatchInterimNotifications: async () => ['del-i1'],
        unclaimBatchInterimNotifications: async () => 1
      }),
      listBots: () => [chief, worker],
      sendToBotSession: async (_b: Bot, sid: string | null, _p: string, routing?: Record<string, unknown>) => {
        sent.push({ sessionId: sid, routing })
        return sid ?? 'sess-chief-interim'
      },
      emitEvent: async () => undefined,
      now: () => 600
    } as never
    await notifyOrQueueBatchInterimReview(interimDeps, interimSibs[0] as never, 600)
    expect(sent.at(-1)!.routing).toMatchObject({ readExternalContent: true })
    noteSessionTurn('sess-chief-interim', 'mgr-i2')
    expect(hasTurnReadExternalContent('sess-chief-interim', 'mgr-i2')).toBe(true)

    // 3. Batch barrier complete wake
    noteSessionTurn('sess-chief-batch', 'mgr-b1')
    markTurnReadExternalContent('sess-sub-b2', 'sub-b2')
    const batchSibs = [
      {
        ...(singleDel as object),
        delegationId: 'del-b1',
        issuerSessionId: 'sess-chief-batch',
        assigneeSessionId: 'sess-sub-b1',
        notifyPolicy: 'batch_all',
        batchId: 'batch-b',
        expectedCount: 2,
        status: 'submitted'
      },
      {
        ...(singleDel as object),
        delegationId: 'del-b2',
        issuerSessionId: 'sess-chief-batch',
        assigneeSessionId: 'sess-sub-b2',
        notifyPolicy: 'batch_all',
        batchId: 'batch-b',
        expectedCount: 2,
        status: 'submitted'
      }
    ]
    const batchDeps = {
      store: () => ({
        listBatchDelegations: async () => batchSibs,
        listWaitingTasks: async () => [],
        listTasksAfter: async () => [],
        claimBatchNotification: async () => true,
        unclaimBatchNotification: async () => 1
      }),
      listBots: () => [chief, worker],
      sendToBotSession: async (_b: Bot, sid: string | null, _p: string, routing?: Record<string, unknown>) => {
        sent.push({ sessionId: sid, routing })
        return sid ?? 'sess-chief-batch'
      },
      emitEvent: async () => undefined,
      now: () => 700
    } as never
    await notifyBatchBarrierIfComplete(batchDeps, batchSibs[1] as never, 700)
    expect(sent.at(-1)!.routing).toMatchObject({ readExternalContent: true })
    noteSessionTurn('sess-chief-batch', 'mgr-b2')
    expect(hasTurnReadExternalContent('sess-chief-batch', 'mgr-b2')).toBe(true)
  })
})
