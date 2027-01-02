// End-to-end tests for Task K: delegation questions, multi-hop escalation, dedup/loop guards,
// approval separation, external taint, workflow/scheduled routing, lifecycle cleanup, and live progress.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import {
  clearTurnExternalReadsForTests,
  hasTurnReadExternalContent,
  markTurnReadExternalContent,
  noteSessionTurn
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { PipelineSessionWaiterRegistry } from '../pelago-pipelines/pelago-pipeline-session-waiters'
import { buildDelegationsSection } from './pelago-company-overview-sections'
import { computeDelegationLiveProgress } from './pelago-delegation-live-progress'
import { QUESTION_ESCALATE_MS } from './pelago-delegation-question-routing'
import { clearAllPipelineQuestionWaitersForTests } from './pelago-delegation-question-session-state'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { ActivePipelineStepContext } from './pelago-delegation-supervisor-types'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

function makeBot(
  id: string,
  name: string,
  org?: Bot['org'],
  options?: { paused?: boolean; agent?: Bot['agent']; chatSessionId?: string | null }
): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: options?.agent ?? 'pelago-direct',
    avatar: null,
    chatSessionId: options?.chatSessionId ?? `chat-${id}`,
    paused: options?.paused ?? false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1,
    updatedAt: 1
  }
}

type DeliveredMsg = {
  botId: string
  sessionId: string | null
  prompt: string
  delivery?: 'queue' | 'now'
  messageId?: string
  readExternalContent?: boolean
}

function createHarness(
  initialBots: Bot[],
  options?: {
    dbPath?: string
    missingSessions?: Set<string>
    pipelineSteps?: Map<string, ActivePipelineStepContext>
    scheduledSessions?: Set<string>
    activePipelineRuns?: Set<string>
  }
) {
  let bots = [...initialBots]
  const store = PelagoOrgStore.open(options?.dbPath ?? ':memory:')
  let currentNow = 100_000
  let sessionSeq = 0
  const delivered: DeliveredMsg[] = []
  const ownerNotified: string[] = []
  const withdrawn: { botId: string; sessionId: string | null; id: string }[] = []
  const missingSessions = options?.missingSessions ?? new Set<string>()
  const pipelineSteps = options?.pipelineSteps ?? new Map<string, ActivePipelineStepContext>()
  const scheduledSessions = options?.scheduledSessions ?? new Set<string>()
  const activePipelineRuns = options?.activePipelineRuns ?? new Set<string>(['prun-1'])

  const makeSupervisor = () =>
    new PelagoDelegationSupervisor({
      store: () => inProcessPelagoOrg(() => store),
      listBots: () => bots,
      readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
      startSubordinateSession: async (bot) => `sess-${bot.id}-${++sessionSeq}`,
      sendToBotSession: async (bot, sessionId, prompt, routing) => {
        delivered.push({
          botId: bot.id,
          sessionId,
          prompt,
          messageId: routing?.messageId
        })
      },
      deliverWorkMessage: async (bot, sessionId, prompt, routing) => {
        if (sessionId && missingSessions.has(sessionId)) {
          return { sessionId, delivered: false }
        }
        delivered.push({
          botId: bot.id,
          sessionId,
          prompt,
          delivery: routing?.delivery,
          messageId: routing?.messageId,
          readExternalContent: routing?.readExternalContent
        })
        return { sessionId: sessionId ?? bot.chatSessionId ?? `chat-${bot.id}`, delivered: true }
      },
      hasSession: (sid) => !missingSessions.has(sid),
      hasActiveWorkersForSession: () => false,
      withdrawQueuedDelegationWakes: async (bot, sessionId, id) => {
        withdrawn.push({ botId: bot.id, sessionId, id })
      },
      findActivePipelineStepBySession: async (sid) => pipelineSteps.get(sid) ?? null,
      isPipelineRunActive: async (runId) => activePipelineRuns.has(runId),
      isScheduledAutomationSession: (sid) => scheduledSessions.has(sid),
      notifyOwnerQuestion: async (q) => {
        ownerNotified.push(q.questionId)
      },
      emitEvent: async () => {},
      notifyChanged: () => {},
      now: () => currentNow
    })

  return {
    store,
    supervisor: makeSupervisor(),
    recreateSupervisor: makeSupervisor,
    delivered,
    ownerNotified,
    withdrawn,
    setBots: (next: Bot[]) => {
      bots = [...next]
    },
    setNow: (ms: number) => {
      currentNow = ms
    },
    advanceMs: (delta: number) => {
      currentNow += delta
    }
  }
}

afterEach(() => {
  clearAllPipelineQuestionWaitersForTests()
  clearTurnExternalReadsForTests()
})

describe('Task K: delegation questions, escalation, guards, and live progress', () => {
  it('keeps task in_progress while waiting, suppresses auto-harvest & watchdog stall, excludes wait time, and returns answer to the same chat', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, dev])
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief-origin',
        toBot: 'Dev',
        title: 'Write pricing table',
        body: 'Prepare pricing comparison.',
        timeoutMinutes: 5
      })

      // Ask a question on own active task.
      const asked = await h.supervisor.askQuestion({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        question: 'Should prices include VAT?',
        options: ['Include VAT', 'Exclude VAT']
      })
      expect(asked.ok).toBe(true)
      expect(asked.waitingOn).toBe('Chief')
      expect(asked.question?.currentTargetBotId).toBe('chief')
      expect(asked.question?.currentTargetSessionId).toBe('sess-chief-origin')
      expect(h.store.getDelegation(del.delegationId)?.status).toBe('in_progress')

      // Woke Chief in the exact issuing session with admissible messageId.
      expect(h.delivered).toHaveLength(1)
      expect(h.delivered[0]?.botId).toBe('chief')
      expect(h.delivered[0]?.sessionId).toBe('sess-chief-origin')
      expect(h.delivered[0]?.messageId).toMatch(/^\d{13}-[0-9a-f]{32}$/)

      // Employee finishes unaffected parts and ends its turn -> must NOT auto-capture or settle!
      const turnEnd = await h.supervisor.onSubordinateTurnFinished({
        botId: 'dev',
        sessionId: del.assigneeSessionId!,
        outcome: 'success',
        assistantText: 'Finished layout; pausing for VAT answer.'
      })
      expect(turnEnd?.status).toBe('in_progress')
      expect(h.store.getDelegation(del.delegationId)?.status).toBe('in_progress')

      // 8 minutes pass (> 5m delegation timeout, < 10m question escalation) -> watchdog MUST NOT stall!
      h.advanceMs(8 * 60_000)
      const stalledWhileWaiting = await h.supervisor.sweepStalledDelegations()
      expect(stalledWhileWaiting).toHaveLength(0)
      expect(h.store.getDelegation(del.delegationId)?.status).toBe('in_progress')

      // Chief answers -> delivered back to Dev's SAME session; waiting time does NOT count toward stall!
      const answered = await h.supervisor.answerQuestion({
        callerBot: chief,
        callerSessionId: 'sess-chief-origin',
        questionId: asked.question!.questionId,
        text: 'Exclude VAT'
      })
      expect(answered.ok).toBe(true)
      expect(h.delivered).toHaveLength(2)
      expect(h.delivered[1]?.botId).toBe('dev')
      expect(h.delivered[1]?.sessionId).toBe(del.assigneeSessionId)
      expect(h.delivered[1]?.prompt).toContain('Exclude VAT')
      expect(h.store.getDelegation(del.delegationId)?.waitingPausedMs).toBeGreaterThanOrEqual(8 * 60_000)

      // 3 minutes after answer (< 5m timeout) -> still NOT stalled!
      h.advanceMs(3 * 60_000)
      expect(await h.supervisor.sweepStalledDelegations()).toHaveLength(0)

      // 3 more minutes (6m after answer > 5m timeout) -> now real stall triggers!
      h.advanceMs(3 * 60_000)
      const realStall = await h.supervisor.sweepStalledDelegations()
      expect(realStall).toHaveLength(1)
      expect(realStall[0]?.delegationId).toBe(del.delegationId)
    } finally {
      h.store.dispose()
    }
  })

  it('escalates hop-by-hop C -> B -> A -> Owner on manual forward, 10m timeout, paused/deleted manager, or missing chat; owner sees once and answers straight to C', async () => {
    const a = makeBot('a', 'ChiefA', { role: 'chief', managerBotId: null })
    const b = makeBot('b', 'LeadB', { role: 'lead', managerBotId: 'a' })
    const c = makeBot('c', 'DevC', { role: 'member', managerBotId: 'b' })
    const missingSessions = new Set<string>()
    const h = createHarness([a, b, c], { missingSessions })
    try {
      const dTop = await h.supervisor.dispatch({
        issuerBot: null,
        issuerSessionId: 'sess-owner-chat',
        toBot: 'ChiefA',
        title: 'Launch campaign',
        body: 'Coordinate launch.'
      })
      const dMid = await h.supervisor.dispatch({
        issuerBot: a,
        issuerSessionId: dTop.assigneeSessionId,
        toBot: 'LeadB',
        title: 'Landing page',
        body: 'Coordinate copy.',
        parentDelegationId: dTop.delegationId
      })
      const dLeaf = await h.supervisor.dispatch({
        issuerBot: b,
        issuerSessionId: dMid.assigneeSessionId,
        toBot: 'DevC',
        title: 'Hero copy',
        body: 'Draft hero.',
        parentDelegationId: dMid.delegationId
      })

      // 1. C asks -> goes to B.
      const q1 = await h.supervisor.askQuestion({
        callerBot: c,
        callerSessionId: dLeaf.assigneeSessionId!,
        question: 'Can we mention the 20% discount publicly?'
      })
      expect(q1.question?.currentTargetBotId).toBe('b')

      // 2. B cannot answer and asks the same question upward (auto-linked) -> hops to A!
      const fwd = await h.supervisor.askQuestion({
        callerBot: b,
        callerSessionId: dMid.assigneeSessionId!,
        question: 'Can we mention the 20% discount publicly?'
      })
      expect(fwd.escalated).toBe(true)
      expect(fwd.question?.questionId).toBe(q1.question?.questionId)
      expect(fwd.question?.currentTargetBotId).toBe('a')

      // 3. A does not answer within 10 minutes -> auto-escalates to Owner!
      h.advanceMs(QUESTION_ESCALATE_MS + 1_000)
      await h.supervisor.sweepStalledDelegations()
      const atOwner = h.store.getDelegationQuestion(q1.question!.questionId)!
      expect(atOwner.currentTargetBotId).toBeNull()
      expect(atOwner.originOwnerSessionId).toBe('sess-owner-chat')
      expect(h.ownerNotified).toEqual([q1.question!.questionId])

      // 4. Sweeping again 30m later must NOT notify owner a second time!
      h.advanceMs(30 * 60_000)
      await h.supervisor.sweepStalledDelegations()
      expect(h.ownerNotified).toHaveLength(1)

      // 5. Owner answers ONCE -> answer goes directly to C's session!
      const beforeDeliveryCount = h.delivered.length
      const ownerAns = await h.supervisor.answerQuestion({
        callerBot: null,
        questionId: q1.question!.questionId,
        text: 'Yes, mention 20% discount.'
      })
      expect(ownerAns.ok).toBe(true)
      expect(h.delivered.length).toBe(beforeDeliveryCount + 1)
      expect(h.delivered.at(-1)?.botId).toBe('c')
      expect(h.delivered.at(-1)?.sessionId).toBe(dLeaf.assigneeSessionId)
      expect(h.delivered.at(-1)?.prompt).toContain('Yes, mention 20% discount.')

      // 6. Missing chat / paused manager / deleted manager all auto-skip upward immediately.
      missingSessions.add(dMid.assigneeSessionId!)
      h.setBots([makeBot('a', 'ChiefA', { role: 'chief', managerBotId: null }, { paused: true }), b, c])
      const q2 = await h.supervisor.askQuestion({
        callerBot: c,
        callerSessionId: dLeaf.assigneeSessionId!,
        question: 'Which brand font should we load?'
      })
      // B's chat is missing AND A is paused -> skips straight to Owner!
      expect(q2.question?.currentTargetBotId).toBeNull()
      expect(h.ownerNotified).toContain(q2.question!.questionId)
    } finally {
      h.store.dispose()
    }
  })

  it('deduplicates open & previously answered questions and breaks mutual A <-> B asking cycles', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const a = makeBot('a', 'Alice', { role: 'lead', managerBotId: 'chief' })
    const b = makeBot('b', 'Bob', { role: 'lead', managerBotId: 'chief' })
    const h = createHarness([chief, a, b])
    try {
      const dB = h.store.createDelegation({
        issuerBotId: 'a',
        issuerSessionId: 'sess-a',
        assigneeBotId: 'b',
        assigneeSessionId: 'sess-b-work',
        title: 'Task for Bob',
        body: 'Do X',
        notifyPolicy: 'each',
        grantScopes: [],
        depth: 1,
        maxRevisions: 3,
        timeoutMs: 600_000
      })
      h.store.updateDelegation(dB.delegationId, { status: 'in_progress' })
      const first = await h.supervisor.askQuestion({
        callerBot: b,
        callerSessionId: dB.assigneeSessionId!,
        question: '请问一下：输出货币用美元还是人民币？'
      })
      expect(first.deduplicated).toBeUndefined()
      const deliveredAfterFirst = h.delivered.length

      // Paraphrased duplicate while open -> not re-sent!
      const dupOpen = await h.supervisor.askQuestion({
        callerBot: b,
        callerSessionId: dB.assigneeSessionId!,
        question: '输出货币用美元还是人民币'
      })
      expect(dupOpen.deduplicated).toBe(true)
      expect(dupOpen.alreadyOpen).toBe(true)
      expect(h.delivered.length).toBe(deliveredAfterFirst)

      // Mutual cycle: now Alice works on a delegation issued by Bob and asks a question while Bob waits on Alice.
      const dA = h.store.createDelegation({
        issuerBotId: 'b',
        issuerSessionId: dB.assigneeSessionId!,
        assigneeBotId: 'a',
        assigneeSessionId: 'sess-a-work',
        title: 'Cross-handoff for Alice',
        body: 'Check spec',
        notifyPolicy: 'each',
        grantScopes: [],
        depth: 1,
        maxRevisions: 3,
        timeoutMs: 600_000
      })
      h.store.updateDelegation(dA.delegationId, { status: 'in_progress' })
      const cycleQ = await h.supervisor.askQuestion({
        callerBot: a,
        callerSessionId: 'sess-a-work',
        question: 'Which API version should I target?'
      })
      expect(cycleQ.cycleBroken).toBe(true)
      expect(cycleQ.question?.currentTargetBotId).toBe('chief')

      // Answer Bob's original question -> asking again immediately returns the prior answer!
      await h.supervisor.answerQuestion({
        callerBot: a,
        questionId: first.question!.questionId,
        text: 'Use RMB'
      })
      const dupAnswered = await h.supervisor.askQuestion({
        callerBot: b,
        callerSessionId: dB.assigneeSessionId!,
        question: '请确认输出货币用美元还是人民币？'
      })
      expect(dupAnswered.deduplicated).toBe(true)
      expect(dupAnswered.reusedAnswer).toBe(true)
      expect(dupAnswered.answerText).toBe('Use RMB')
    } finally {
      h.store.dispose()
    }
  })

  it('redirects approval-shaped questions to approval_request and propagates external-content taint on both question and answer', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const directBot = makeBot('direct', 'DirectWorker', { role: 'member', managerBotId: 'chief' }, { agent: 'pelago-direct' })
    const codexBot = makeBot('codex', 'CodexWorker', { role: 'member', managerBotId: 'chief' }, { agent: 'codex' })
    const h = createHarness([chief, directBot, codexBot])
    try {
      const d1 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'DirectWorker',
        title: 'Audit webpage',
        body: 'Check vendor site.'
      })
      const d2 = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'CodexWorker',
        title: 'Run migration',
        body: 'Apply schema.'
      })

      // Round 2 Item 2: unblocked questions send normally with a reminder; only actively blocked step/tool questions are refused.
      const skipRes = await h.supervisor.askQuestion({
        callerBot: directBot,
        callerSessionId: d1.assigneeSessionId!,
        question: '可以跳过校验步骤吗？'
      })
      expect(skipRes.ok).toBe(true)
      expect(skipRes.message).toContain('approval_request')

      const toolRes = await h.supervisor.askQuestion({
        callerBot: codexBot,
        callerSessionId: d2.assigneeSessionId!,
        question: 'Can I use an outside tool to deploy this?'
      })
      expect(toolRes.ok).toBe(true)
      expect(toolRes.message).toContain('bot approval request')
      expect(h.store.listDelegationQuestions({ openOnly: true })).toHaveLength(2)

      // External-content taint propagation across BOTH question and answer.
      markTurnReadExternalContent(d1.assigneeSessionId!)
      try {
        const taintedQ = await h.supervisor.askQuestion({
          callerBot: directBot,
          callerSessionId: d1.assigneeSessionId!,
          question: 'The vendor page lists two SKUs; which one do we buy?'
        })
        expect(taintedQ.question?.readExternalContent).toBe(true)
        expect(h.delivered.at(-1)?.readExternalContent).toBe(true)
        expect(h.delivered.at(-1)?.prompt).toContain('[Pelago: external content involved')

        const taintedAns = await h.supervisor.answerQuestion({
          callerBot: chief,
          questionId: taintedQ.question!.questionId,
          text: 'Buy SKU-B.'
        })
        expect(taintedAns.question.answerReadExternalContent).toBe(true)
        expect(h.delivered.at(-1)?.readExternalContent).toBe(true)
        expect(h.delivered.at(-1)?.prompt).toContain('[Pelago: external content involved')
        // Advancing the asking session to the resumed turn binds the pending external-content taint.
        noteSessionTurn(d1.assigneeSessionId!, 'turn-resumed-after-answer')
        expect(hasTurnReadExternalContent(d1.assigneeSessionId!, 'turn-resumed-after-answer')).toBe(
          true
        )
      } finally {
        clearTurnExternalReadsForTests()
      }
    } finally {
      h.store.dispose()
    }
  })

  it('supports workflow step questions without timing out the step and redirects scheduled tasks to needs-owner', async () => {
    const initiator = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const stepBot = makeBot('analyst', 'Analyst', { role: 'member', managerBotId: 'chief' })
    const pipelineSteps = new Map<string, ActivePipelineStepContext>([
      [
        'sess-pipe-step-1',
        {
          runId: 'prun-1',
          stepExecId: 'pstep-1',
          pipelineName: 'Weekly Revenue Pack',
          nodeTitle: 'Verify anomalies',
          initiatedByBotId: 'chief',
          ownerSessionId: 'sess-owner'
        }
      ]
    ])
    const h = createHarness([initiator, stepBot], {
      pipelineSteps,
      scheduledSessions: new Set(['sess-sched-1'])
    })
    try {
      // Scheduled automation has no delegator -> redirect to run_result needs-owner.
      const sched = await h.supervisor.askQuestion({
        callerBot: stepBot,
        callerSessionId: 'sess-sched-1',
        question: 'Should I email all customers?'
      })
      expect(sched.ok).toBe(false)
      expect(sched.redirectedToNeedsOwner).toBe(true)
      expect(sched.message).toContain('needs-owner')

      // Workflow step waits without failing while question is open.
      const waiters = new PipelineSessionWaiterRegistry()
      const ac = new AbortController()
      const stepPromise = waiters.waitForTurn('prun-1', 'analyst', 'sess-pipe-step-1', 120, ac.signal)
      const pipeQ = await h.supervisor.askQuestion({
        callerBot: stepBot,
        callerSessionId: 'sess-pipe-step-1',
        question: 'Keep negative refunds in totals?'
      })
      expect(pipeQ.ok).toBe(true)
      expect(pipeQ.question?.sourceKind).toBe('pipeline_step')
      expect(pipeQ.question?.currentTargetBotId).toBe('chief')

      // Intermediate turn finish while waiting MUST NOT settle the step!
      waiters.settle({
        sessionId: 'sess-pipe-step-1',
        ok: true,
        text: 'Waiting for Chief answer.'
      })
      await new Promise((r) => setTimeout(r, 150))
      expect(waiters.hasActiveSession('sess-pipe-step-1')).toBe(true)

      // Answering clears wait tracking so the resumed turn settles cleanly.
      await h.supervisor.answerQuestion({
        callerBot: initiator,
        questionId: pipeQ.question!.questionId,
        text: 'Yes, include refunds.'
      })
      waiters.settle({
        sessionId: 'sess-pipe-step-1',
        ok: true,
        text: 'Final verified revenue totals ready.'
      })
      const settled = await stepPromise
      expect(settled.ok).toBe(true)
      expect(settled.text).toContain('Final verified revenue totals')
    } finally {
      h.store.dispose()
    }
  })

  it('survives restart, cleans up on cancel/pause, rejects late answers, records progress quietly, and queues issuer check-ins', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-q-restart-'))
    const dbPath = join(dir, 'pelago-org.sqlite')
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, dev], { dbPath })
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Dev',
        title: 'Build export CSV',
        body: 'Export monthly rows.'
      })

      // Req 8: recordProgress writes note without waking anyone.
      const beforeProg = h.delivered.length
      const updated = await h.supervisor.recordProgress({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        note: 'Writing export-csv.ts header columns'
      })
      expect(updated.progressNote).toBe('Writing export-csv.ts header columns')
      expect(h.delivered.length).toBe(beforeProg)

      // Honest live progress never invents percentages.
      const botMap = new Map([
        ['chief', 'Chief'],
        ['dev', 'Dev']
      ])
      const liveExplicit = computeDelegationLiveProgress({
        delegation: updated,
        botNameById: botMap,
        now: 160_000
      })
      expect(liveExplicit.note).toBe('Writing export-csv.ts header columns')
      expect(liveExplicit.note).not.toContain('%')

      // Req 10: issuer proactively asks active assignee -> into the running turn, which goes on. Behind it, the old
      // version was handed in before the question was read.
      const checkIn = await h.supervisor.askQuestion({
        callerBot: chief,
        callerSessionId: 'sess-chief',
        delegationId: del.delegationId,
        question: 'Did you include archived rows?'
      })
      expect(checkIn.ok).toBe(true)
      expect(checkIn.direction).toBe('downward')
      expect(h.delivered.at(-1)?.botId).toBe('dev')
      expect(h.delivered.at(-1)?.delivery).toBe('now')
      expect(h.store.getDelegation(del.delegationId)?.status).toBe('in_progress')

      // Assignee replies to downward check-in -> routed back to issuer.
      const reply = await h.supervisor.answerQuestion({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        questionId: checkIn.question!.questionId,
        text: 'Excluded archived rows as agreed.'
      })
      expect(reply.ok).toBe(true)
      expect(h.delivered.at(-1)?.botId).toBe('chief')

      // Upward question survives restart and escalates after 10m via reconcileQuestionsOnStartup.
      const qUp = await h.supervisor.askQuestion({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        question: 'Should date column use UTC or local time?'
      })
      const liveWaiting = computeDelegationLiveProgress({
        delegation: h.store.getDelegation(del.delegationId)!,
        botNameById: botMap,
        openUpwardQuestion: qUp.question!,
        now: 900_000
      })
      expect(liveWaiting.source).toBe('waiting_answer')
      expect(liveWaiting.waitingOnName).toBe('Chief')

      // Overview never marks waiting_answer delegation as overdue and includes note/elapsed/waitingOn.
      const overviewSection = buildDelegationsSection(
        [{ ...h.store.getDelegation(del.delegationId)!, liveProgress: liveWaiting }],
        {
          callerBotId: 'chief',
          isCompanyWide: true,
          subordinateIds: new Set(['dev']),
          subordinateNames: new Set(['Dev']),
          subordinateDeptNames: new Set(),
          botNameById: botMap,
          secrets: [],
          now: 900_000,
          windowStart: 0,
          locale: 'en'
        }
      )
      expect(overviewSection.overdue.total).toBe(0)
      expect(overviewSection.inProgress.total).toBe(1)
      expect(overviewSection.inProgress.items[0]?.detail).toContain('Chief')

      // Simulated app restart: new supervisor resumes timer and escalates past 10m.
      const restarted = h.recreateSupervisor()
      h.advanceMs(QUESTION_ESCALATE_MS + 1_000)
      await restarted.reconcileQuestionsOnStartup()
      expect(h.store.getDelegationQuestion(qUp.question!.questionId)?.currentTargetBotId).toBeNull()

      // Cancel delegation -> closes open question, withdraws wakes, and late answer reports taskEnded.
      await restarted.actOnDelegation({
        callerBot: chief,
        delegationId: del.delegationId,
        action: 'cancel',
        feedback: 'No longer needed'
      })
      expect(h.store.getDelegationQuestion(qUp.question!.questionId)?.status).toBe('canceled')
      expect(h.withdrawn.some((w) => w.id === qUp.question!.questionId)).toBe(true)

      const late = await restarted.answerQuestion({
        callerBot: null,
        questionId: qUp.question!.questionId,
        text: 'Use UTC'
      })
      expect(late.ok).toBe(false)
      expect(late.taskEnded).toBe(true)
      expect(late.message).toMatch(/already ended/i)
    } finally {
      h.store.dispose()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
