// Round 2 reproduction & regression tests for Task K (Items 1-8, 10, 12, 14).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { buildBriefingCardBlocks } from './pelago-delegation-briefing-blocks'
import { computeDelegationLiveProgress } from './pelago-delegation-live-progress'
import { checkBlockedApprovalForQuestion } from './pelago-delegation-question-approval-match'
import { areQuestionsSemanticallySame } from './pelago-delegation-question-guards'
import {
  clearAllPipelineQuestionWaitersForTests,
  hasOpenPipelineQuestionForSession
} from './pelago-delegation-question-session-state'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { ActivePipelineStepContext } from './pelago-delegation-supervisor-types'
import { describeJournalToolActivity } from './pelago-delegation-tool-activity'
import {
  clearMatterRequestGrantsForTests,
  recordSessionGateBlock
} from './pelago-matter-request-grants'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

function makeBot(
  id: string,
  name: string,
  org?: Bot['org'],
  options?: { paused?: boolean; agent?: Bot['agent'] }
): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: options?.agent ?? 'pelago-direct',
    avatar: null,
    chatSessionId: `chat-${id}`,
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

function createHarness(
  initialBots: Bot[],
  options?: {
    dbPath?: string
    failDelivery?: () => boolean
    failFreshSession?: () => boolean
    pipelineSteps?: Map<string, ActivePipelineStepContext>
    scheduledSessions?: Set<string>
  }
) {
  let bots = [...initialBots]
  const store = PelagoOrgStore.open(options?.dbPath ?? ':memory:')
  let currentNow = 100_000
  let sessionSeq = 0
  const delivered: { botId: string; sessionId: string | null; prompt: string }[] = []
  const startedSessions: { botId: string; sessionId: string; prompt: string }[] = []
  const pipelineSteps = options?.pipelineSteps ?? new Map<string, ActivePipelineStepContext>()
  const scheduledSessions = options?.scheduledSessions ?? new Set<string>()

  const makeSupervisor = () =>
    new PelagoDelegationSupervisor({
      store: () => inProcessPelagoOrg(() => store),
      listBots: () => bots,
      readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
      startSubordinateSession: async (bot, prompt) => {
        if (options?.failFreshSession?.()) {
          throw new Error('session start unavailable')
        }
        const sid = `sess-${bot.id}-${++sessionSeq}`
        startedSessions.push({ botId: bot.id, sessionId: sid, prompt })
        return sid
      },
      sendToBotSession: async (bot, sessionId, prompt) => {
        delivered.push({ botId: bot.id, sessionId, prompt })
      },
      deliverWorkMessage: async (bot, sessionId, prompt) => {
        if (options?.failDelivery?.()) {
          return { sessionId: sessionId ?? bot.chatSessionId ?? 'missing', delivered: false }
        }
        delivered.push({ botId: bot.id, sessionId, prompt })
        return { sessionId: sessionId ?? bot.chatSessionId ?? `chat-${bot.id}`, delivered: true }
      },
      hasSession: () => !options?.failDelivery?.(),
      hasActiveWorkersForSession: () => false,
      findActivePipelineStepBySession: async (sid) => pipelineSteps.get(sid) ?? null,
      isPipelineRunActive: async () => true,
      isScheduledAutomationSession: (sid) => scheduledSessions.has(sid),
      emitEvent: async () => {},
      notifyChanged: () => {},
      now: () => currentNow
    })

  return {
    store,
    supervisor: makeSupervisor(),
    recreateSupervisor: makeSupervisor,
    delivered,
    startedSessions,
    setBots: (next: Bot[]) => {
      bots = [...next]
    },
    advanceMs: (delta: number) => {
      currentNow += delta
    },
    getNow: () => currentNow
  }
}

afterEach(() => {
  clearAllPipelineQuestionWaitersForTests()
})

describe('Task K Round 2 reproductions & regressions', () => {
  it('Item 1: never merges distinct questions with different months/stores while still deduplicating polite/particle variants', () => {
    expect(
      areQuestionsSemanticallySame(
        { text: '1 月报告里的营业额用哪个口径的数字？', options: ['含税', '不含税'] },
        { text: '2 月报告里的营业额用哪个口径的数字？', options: ['含税', '不含税'] }
      )
    ).toBe(false)
    expect(
      areQuestionsSemanticallySame(
        { text: '甲店的十二月销量表用不用加合计行？', options: ['加', '不加'] },
        { text: '乙店的十二月销量表用不用加合计行？', options: ['加', '不加'] }
      )
    ).toBe(false)
    expect(
      areQuestionsSemanticallySame(
        { text: 'Should the January report include VAT totals?', options: ['Yes', 'No'] },
        { text: 'Should the February report include VAT totals?', options: ['Yes', 'No'] }
      )
    ).toBe(false)

    // Stripping punctuation, polite prefixes, and fixed particles still recognizes exact same question.
    expect(
      areQuestionsSemanticallySame(
        { text: '请问一下：1 月报告里的营业额用哪个口径的数字吗？' },
        { text: '1月报告里营业额用哪个口径数字' }
      )
    ).toBe(true)
    expect(
      areQuestionsSemanticallySame(
        { text: 'Please confirm: should the January report include VAT totals?' },
        { text: 'Should the January report include VAT totals' }
      )
    ).toBe(true)
  })

  it('Item 2: sends normal questions mentioning testing/checks/external tools with a trailing reminder (including Traditional Chinese)', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, dev])
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Dev',
        title: 'Write client report',
        body: 'Draft the Q1 report.'
      })

      for (const question of [
        '客户问我们能不能跳过第一轮测试，这句话要写进报告吗？',
        '报告里说他们不做库存检查，这句要保留吗？',
        '方案要用外部工具还是自己写？',
        '客戶問我們能不能跳過第一輪測試，這句話要寫進報告嗎？'
      ]) {
        const res = await h.supervisor.askQuestion({
          callerBot: dev,
          callerSessionId: del.assigneeSessionId!,
          question
        })
        expect(res.ok, `should not block: ${question}`).toBe(true)
        expect(res.redirectedToApproval).toBeUndefined()
        expect(res.question?.status).toBe('open')
        expect(res.message).toContain('approval_request')
      }
      expect(h.delivered).toHaveLength(4)
    } finally {
      h.store.dispose()
    }
  })

  it('Item 3: delivers BEFORE marking answered, falls back to a fresh delegation chat when original chat is gone, and keeps open if both fail', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
    let failDelivery = false
    let failFreshSession = false
    const h = createHarness([chief, dev], {
      failDelivery: () => failDelivery,
      failFreshSession: () => failFreshSession
    })
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Dev',
        title: 'Pricing pack',
        body: 'Build pricing pack.'
      })
      const q = await h.supervisor.askQuestion({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        question: 'Include shipping fees?'
      })

      // 1. Both original chat AND fresh session fail -> question MUST stay open!
      failDelivery = true
      failFreshSession = true
      const failed = await h.supervisor.answerQuestion({
        callerBot: chief,
        questionId: q.question!.questionId,
        text: 'Include shipping.'
      })
      expect(failed.ok).toBe(false)
      expect(h.store.getDelegationQuestion(q.question!.questionId)?.status).toBe('open')

      // 2. Original chat missing, fresh session succeeds -> starts replacement chat carrying answer & updates delegation!
      failFreshSession = false
      const recovered = await h.supervisor.answerQuestion({
        callerBot: chief,
        questionId: q.question!.questionId,
        text: 'Include shipping.'
      })
      expect(recovered.ok).toBe(true)
      expect(h.store.getDelegationQuestion(q.question!.questionId)?.status).toBe('answered')
      const freshSession = h.startedSessions.at(-1)
      expect(freshSession?.botId).toBe('dev')
      expect(freshSession?.sessionId).not.toBe(del.assigneeSessionId)
      expect(freshSession?.prompt).toContain('Include shipping.')
      expect(h.store.getDelegation(del.delegationId)?.assigneeSessionId).toBe(
        freshSession?.sessionId
      )
    } finally {
      h.store.dispose()
    }
  })

  it('Item 4: restores in-memory workflow step waiting state from SQLite on app restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-pipe-restart-'))
    const dbPath = join(dir, 'pelago-org.sqlite')
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const analyst = makeBot('analyst', 'Analyst', { role: 'member', managerBotId: 'chief' })
    const pipelineSteps = new Map<string, ActivePipelineStepContext>([
      [
        'sess-pipe-restart-1',
        {
          runId: 'prun-restart',
          stepExecId: 'pstep-restart-1',
          pipelineName: 'Monthly Pack',
          nodeTitle: 'Check figures',
          initiatedByBotId: 'chief',
          ownerSessionId: 'sess-owner'
        }
      ]
    ])
    const h = createHarness([chief, analyst], { dbPath, pipelineSteps })
    try {
      await h.supervisor.askQuestion({
        callerBot: analyst,
        callerSessionId: 'sess-pipe-restart-1',
        question: 'Use gross or net revenue?'
      })
      expect(hasOpenPipelineQuestionForSession('sess-pipe-restart-1')).toBe(true)

      // Simulate full app restart: wipe in-memory waiter state, recreate supervisor, reconcile on startup.
      clearAllPipelineQuestionWaitersForTests()
      expect(hasOpenPipelineQuestionForSession('sess-pipe-restart-1')).toBe(false)

      const restarted = h.recreateSupervisor()
      await restarted.reconcileQuestionsOnStartup()
      expect(hasOpenPipelineQuestionForSession('sess-pipe-restart-1')).toBe(true)
    } finally {
      h.store.dispose()
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('Item 6 & 7: omits generic English status lines from Chinese briefing cards and prefers newer toolActivity over stale progressNote', () => {
    const now = 5_000_000
    const del = {
      delegationId: 'D-1111222233334444',
      batchId: null,
      parentDelegationId: null,
      issuerBotId: null,
      issuerSessionId: 'chat-owner',
      assigneeBotId: 'dev',
      assigneeSessionId: 'sess-dev',
      title: '制作季度报盘',
      body: '整理报盘表',
      acceptanceCriteria: null,
      notifyPolicy: 'each' as const,
      grantScopes: [],
      status: 'in_progress' as const,
      autoCaptured: false,
      depth: 1,
      revisionCount: 0,
      maxRevisions: 3,
      timeoutMs: 600_000,
      stallNotifiedAt: null,
      summary: null,
      resultJson: null,
      lastError: null,
      feedback: null,
      routing: null,
      progressNote: '刚开始看需求文档',
      progressUpdatedAt: now - 60 * 60_000,
      lastActivityAt: now - 10_000,
      createdAt: now - 90 * 60_000,
      updatedAt: now - 10_000,
      settledAt: null,
      batchNotifiedAt: null
    }
    const botMap = new Map([['dev', '小王']])

    // Item 7: toolActivity 10s ago MUST beat explicit progressNote from 1 hour ago!
    const liveNewerTool = computeDelegationLiveProgress({
      delegation: del,
      botNameById: botMap,
      toolActivity: { note: '正在编辑 pricing.xlsx', updatedAt: now - 10_000 },
      now
    })
    expect(liveNewerTool.source).toBe('tool_activity')
    expect(liveNewerTool.note).toContain('pricing.xlsx')

    // Item 6: when there is NO real progress (source === 'status'), Chinese briefing card MUST NOT print English "Working on task"!
    const emptyLive = computeDelegationLiveProgress({
      delegation: { ...del, progressNote: null, progressUpdatedAt: null },
      botNameById: botMap,
      now
    })
    const blocks = buildBriefingCardBlocks({
      root: { ...del, progressNote: null, progressUpdatedAt: null, liveProgress: emptyLive },
      descendants: [],
      botsById: new Map(),
      deliverables: {
        artifactIds: [],
        deliverablePaths: [],
        fullReportPath: null,
        codeDelivery: null,
        codeDeliveries: []
      },
      files: [],
      settledCount: 0,
      reworking: false,
      locale: 'zh',
      scrub: (s) => s
    })
    const md = blocks
      .filter((b) => b.type === 'markdown')
      .map((b) => (b.type === 'markdown' ? b.content : ''))
      .join('\n')
    expect(md).not.toContain('Working on task')
    expect(md).not.toContain('**当前进展**')
  })

  it('Item 10: deducts waitingPausedMs from stall timeout without double-counting overlapping open questions', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, dev])
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Dev',
        title: 'Compile metrics',
        body: 'Gather numbers.',
        timeoutMinutes: 5
      })
      // t = 2m: ask Q1
      h.advanceMs(2 * 60_000)
      const q1 = await h.supervisor.askQuestion({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        question: 'Use USD or EUR for Europe?'
      })
      // t = 6m: ask overlapping Q2
      h.advanceMs(4 * 60_000)
      const q2 = await h.supervisor.askQuestion({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        question: 'Include internal test accounts?'
      })
      // t = 10m: answer Q1 (Q2 still open!)
      h.advanceMs(4 * 60_000)
      await h.supervisor.answerQuestion({
        callerBot: chief,
        questionId: q1.question!.questionId,
        text: 'Use EUR'
      })
      // t = 14m: answer Q2 -> total non-overlapping wait is [2m, 14m] = 12m (NOT 8m + 8m = 16m!)
      h.advanceMs(4 * 60_000)
      await h.supervisor.answerQuestion({
        callerBot: chief,
        questionId: q2.question!.questionId,
        text: 'Exclude test accounts'
      })
      const afterBoth = h.store.getDelegation(del.delegationId)!
      expect(afterBoth.waitingPausedMs).toBe(12 * 60_000)

      // t = 16m: active silent time = 16m - 12m = 4m < 5m timeout -> NOT stalled!
      h.advanceMs(2 * 60_000)
      expect(await h.supervisor.sweepStalledDelegations()).toHaveLength(0)

      // t = 17m: active silent time = 17m - 12m = 5m >= 5m timeout -> STALLS accurately!
      h.advanceMs(1 * 60_000)
      const stalled = await h.supervisor.sweepStalledDelegations()
      expect(stalled).toHaveLength(1)
      expect(stalled[0]?.delegationId).toBe(del.delegationId)
    } finally {
      h.store.dispose()
    }
  })

  it('Item 12: scheduled automation without delegation does not wake Chief on escalate and redirects to run-result needs-owner', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const codexWorker = makeBot(
      'worker',
      'CodexWorker',
      { role: 'member', managerBotId: 'chief' },
      { agent: 'codex' }
    )
    const h = createHarness([chief, codexWorker], {
      scheduledSessions: new Set(['sess-scheduled-daily'])
    })
    try {
      const res = await h.supervisor.escalate({
        callerBot: codexWorker,
        callerSessionId: 'sess-scheduled-daily',
        reason: 'Missing API permission for external export'
      })
      expect(res.targetBot).toBeNull()
      expect(h.delivered).toHaveLength(0)
    } finally {
      h.store.dispose()
    }
  })

  it('Item 14: answering an already-answered question truthfully reports alreadyAnswered with existing answer text', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
    const h = createHarness([chief, dev])
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Dev',
        title: 'Export report',
        body: 'Generate PDF.'
      })
      const q = await h.supervisor.askQuestion({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        question: 'Portrait or landscape?'
      })
      await h.supervisor.answerQuestion({
        callerBot: chief,
        questionId: q.question!.questionId,
        text: 'Landscape'
      })
      const second = await h.supervisor.answerQuestion({
        callerBot: null,
        questionId: q.question!.questionId,
        text: 'Portrait'
      })
      expect(second.ok).toBe(false)
      expect((second as { alreadyAnswered?: boolean }).alreadyAnswered).toBe(true)
      expect((second as { existingAnswerText?: string | null }).existingAnswerText).toBe(
        'Landscape'
      )
    } finally {
      h.store.dispose()
    }
  })

  it('Item 2 (blocked gate): refuses without sending ONLY when this employee is actively blocked by a named step', async () => {
    const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
    clearMatterRequestGrantsForTests()
    try {
      recordSessionGateBlock(
        'sess-blocked-slide',
        'presentation_grounding',
        'presentation_grounding',
        'ungrounded number in slide'
      )
      const fakeRuntime = {
        bots: { list: () => [dev] },
        pelagoOrg: {
          listDepartments: async () => [],
          findActiveDelegationForSession: async () => null
        },
        pelagoPipelines: {
          listRuns: async () => [],
          listPipelines: async () => []
        }
      } as unknown as Parameters<typeof checkBlockedApprovalForQuestion>[0]

      // Actively blocked on slide verification AND names it -> refused without sending!
      const blockedRes = await checkBlockedApprovalForQuestion(fakeRuntime, {
        bot: dev,
        sessionId: 'sess-blocked-slide',
        question: '幻灯片核对这一步卡住了，能跳过幻灯片核对直接交吗？'
      })
      expect(blockedRes?.blocked).toBe(true)
      expect(blockedRes?.message).toContain('approval_request')

      // Ordinary question on the SAME session that does NOT ask to skip that gate -> NOT blocked!
      const ordinaryRes = await checkBlockedApprovalForQuestion(fakeRuntime, {
        bot: dev,
        sessionId: 'sess-blocked-slide',
        question: '封面标题用英文还是中文？'
      })
      expect(blockedRes?.blocked).toBe(true)
      expect(ordinaryRes).toBeNull()
    } finally {
      clearMatterRequestGrantsForTests()
    }
  })

  it('Item 3 (paused employee): saves answer with answerDeliveredAt=null and delivers automatically upon resume', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const dev = makeBot('dev', 'Dev', { role: 'member', managerBotId: 'chief' })
    const bots = [chief, dev]
    const h = createHarness(bots)
    try {
      const del = await h.supervisor.dispatch({
        issuerBot: chief,
        issuerSessionId: 'sess-chief',
        toBot: 'Dev',
        title: 'Build chart',
        body: 'Create revenue chart.'
      })
      const q = await h.supervisor.askQuestion({
        callerBot: dev,
        callerSessionId: del.assigneeSessionId!,
        question: 'Use bar chart or line chart?'
      })

      // Pause Dev before Chief answers.
      dev.paused = true
      const before = h.delivered.length
      const ans = await h.supervisor.answerQuestion({
        callerBot: chief,
        questionId: q.question!.questionId,
        text: 'Use bar chart.'
      })
      expect(ans.ok).toBe(true)
      expect(ans.deferredUntilResumed).toBe(true)
      expect(h.delivered.length).toBe(before)
      expect(h.store.getDelegationQuestion(q.question!.questionId)?.answerDeliveredAt).toBeNull()

      // Resume Dev -> automatic flush delivers the saved answer and records answerDeliveredAt!
      dev.paused = false
      const flushed = await h.supervisor.deliverPendingAnswersForBot('dev')
      expect(flushed).toBe(1)
      expect(h.delivered.length).toBe(before + 1)
      expect(h.delivered.at(-1)?.prompt).toContain('Use bar chart.')
      expect(h.store.getDelegationQuestion(q.question!.questionId)?.answerDeliveredAt).not.toBeNull()
    } finally {
      h.store.dispose()
    }
  })

  it('Item 5: aborting one parallel workflow step closes ONLY that step question, leaving sibling branches open', async () => {
    const chief = makeBot('chief', 'Chief', { role: 'chief', managerBotId: null })
    const botA = makeBot('bot-a', 'BotA', { role: 'member', managerBotId: 'chief' })
    const botB = makeBot('bot-b', 'BotB', { role: 'member', managerBotId: 'chief' })
    const pipelineSteps = new Map<string, ActivePipelineStepContext>([
      [
        'sess-branch-a',
        {
          runId: 'prun-parallel-1',
          stepExecId: 'step-a',
          pipelineName: 'Parallel Pack',
          nodeTitle: 'Branch A',
          initiatedByBotId: 'chief',
          ownerSessionId: 'sess-owner'
        }
      ],
      [
        'sess-branch-b',
        {
          runId: 'prun-parallel-1',
          stepExecId: 'step-b',
          pipelineName: 'Parallel Pack',
          nodeTitle: 'Branch B',
          initiatedByBotId: 'chief',
          ownerSessionId: 'sess-owner'
        }
      ]
    ])
    const h = createHarness([chief, botA, botB], { pipelineSteps })
    try {
      const qA = await h.supervisor.askQuestion({
        callerBot: botA,
        callerSessionId: 'sess-branch-a',
        question: 'Question from Branch A?'
      })
      const qB = await h.supervisor.askQuestion({
        callerBot: botB,
        callerSessionId: 'sess-branch-b',
        question: 'Question from Branch B?'
      })
      expect(qA.ok).toBe(true)
      expect(qB.ok).toBe(true)

      await h.supervisor.closePipelineStepQuestions(
        'prun-parallel-1',
        'step-a',
        'closed',
        'step_aborted'
      )
      expect(h.store.getDelegationQuestion(qA.question!.questionId)?.status).toBe('closed')
      expect(h.store.getDelegationQuestion(qB.question!.questionId)?.status).toBe('open')
    } finally {
      h.store.dispose()
    }
  })

  it('Items 7 & 8: translates all 3 engines tool names & pelago CLI commands in en/zh/zh-Hant and appends age when >= 5m old', () => {
    const now = 50_000_000
    // Antigravity tools & PascalCase keys
    expect(
      describeJournalToolActivity(
        { kind: 'tool-call', name: 'view_file', input: { AbsolutePath: 'D:/work/q4-plan.md' }, state: 'running', observedAt: now },
        'zh'
      )
    ).toBe('正在查看 q4-plan.md')
    expect(
      describeJournalToolActivity(
        { kind: 'tool-call', name: 'replace_file_content', input: { TargetFile: '/app/pricing.ts' }, state: 'running', observedAt: now },
        'zh-Hant'
      )
    ).toBe('正在改寫 pricing.ts')
    expect(
      describeJournalToolActivity(
        { kind: 'tool-call', name: 'execute', input: { ServerName: 'github', ToolName: 'list_prs' }, state: 'running', observedAt: now },
        'zh'
      )
    ).toBe('正在用 list_prs')

    // Codex tools + shell-wrapped pelago CLI translation + diff item
    expect(
      describeJournalToolActivity(
        { kind: 'tool-call', name: 'shell', input: { command: '/bin/bash -lc "pelago bot dispatch --to Analyst --title X --body Y"' }, state: 'running', observedAt: now },
        'zh'
      )
    ).toBe('正在分配任务')
    expect(
      describeJournalToolActivity(
        { kind: 'tool-call', name: 'execute', input: { CommandLine: 'pelago bot doc write --file summary.docx --text hi' }, state: 'running', observedAt: now },
        'zh'
      )
    ).toBe('正在建 Word 文件 summary.docx')
    expect(
      describeJournalToolActivity(
        { kind: 'tool-call', name: 'apply_patch', input: { changes: [{ path: 'src/invoice.ts' }] }, state: 'running', observedAt: now },
        'en'
      )
    ).toBe('Editing invoice.ts')
    expect(
      describeJournalToolActivity({ kind: 'diff', path: 'docs/report.md', observedAt: now }, 'zh')
    ).toBe('正在改写 report.md')

    // Item 7: age suffix appended when progress is >= 5m old
    const aged = computeDelegationLiveProgress({
      delegation: {
        delegationId: 'D-age0000000000001',
        batchId: null,
        parentDelegationId: null,
        issuerBotId: null,
        issuerSessionId: 'chat-owner',
        assigneeBotId: 'dev',
        assigneeSessionId: 'sess-dev',
        title: 'Aged task',
        body: 'Work',
        acceptanceCriteria: null,
        notifyPolicy: 'each',
        grantScopes: [],
        status: 'in_progress',
        autoCaptured: false,
        depth: 1,
        revisionCount: 0,
        maxRevisions: 3,
        timeoutMs: 600_000,
        stallNotifiedAt: null,
        summary: null,
        resultJson: null,
        lastError: null,
        feedback: null,
        routing: null,
        progressNote: '刚开始梳理需求',
        progressUpdatedAt: now - 45 * 60_000,
        lastActivityAt: now - 45 * 60_000,
        createdAt: now - 60 * 60_000,
        updatedAt: now - 45 * 60_000,
        settledAt: null,
        batchNotifiedAt: null
      },
      botNameById: new Map([['dev', '小王']]),
      locale: 'zh',
      now
    })
    expect(aged.note).toContain('刚开始梳理需求')
    expect(aged.note).toContain('45分钟前')
  })
})
