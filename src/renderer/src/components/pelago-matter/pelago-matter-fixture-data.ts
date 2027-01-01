// Matters as the host sends them, for the pictures and the tests of the page: names and orders of a small cafe.
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoMatterDetails,
  PelagoMatterEvent,
  PelagoMatterPart
} from '../../../../shared/ztc-bots/pelago-matter-contract'

/** Noon, so that no picture crosses midnight. */
export const FIXTURE_NOW = new Date(2027, 0, 1, 15, 2).getTime()
const at = (hour: number, minute: number): number => new Date(2027, 0, 1, hour, minute).getTime()

export function fixtureTask(fields: Partial<PelagoDelegationRecord> = {}): PelagoDelegationRecord {
  return {
    delegationId: 'D-root', batchId: null, parentDelegationId: null, issuerBotId: null, issuerSessionId: null,
    assigneeBotId: 'lin', assigneeSessionId: 'chat-lin', title: '元旦促销方案',
    body: '做一份元旦促销方案，预算 2000 元以内，写好推文并发到公众号。', acceptanceCriteria: null,
    notifyPolicy: 'each', grantScopes: [], status: 'in_progress', autoCaptured: false, depth: 1, revisionCount: 0,
    maxRevisions: 3, timeoutMs: 1_800_000, stallNotifiedAt: null, summary: null, resultJson: null, lastError: null,
    feedback: null, lastActivityAt: at(14, 48), createdAt: at(14, 0), updatedAt: at(14, 48), settledAt: null, ...fields
  }
}

export function fixtureSheet(fields: Partial<PelagoGovernanceProposalRecord> = {}): PelagoGovernanceProposalRecord {
  return {
    proposalId: 'P-1', actorBotId: 'ye', actorBotName: '叶青', authorizedByBotId: null, delegationId: 'D-post',
    action: 'exec.browser_action', targetId: 'mp.weixin.qq.com', summary: '把推文《新年第一杯》发到公众号', reason: null,
    payloadJson: JSON.stringify({ sessionId: 'chat-ye', purpose: '把推文《新年第一杯》发到公众号，发布后别人就能看到' }),
    status: 'pending', approverBotId: null, decisionNote: null, createdAt: at(14, 48), decidedAt: null, ...fields
  }
}

export const fixturePart = (fields: Partial<PelagoMatterPart>): PelagoMatterPart => ({
  id: 'D-root', kind: 'task', title: '元旦促销方案', level: 0, who: '林知夏', botId: 'lin', sessionId: 'chat-lin',
  givenBy: null, status: 'in_progress', progress: null, error: null, claimsMark: null, ...fields
})

export const fixtureEvent = (fields: Partial<PelagoMatterEvent> & Pick<PelagoMatterEvent, 'kind'>): PelagoMatterEvent => ({
  id: `${fields.kind}:${fields.at ?? 0}:${fields.title ?? ''}`, at: at(14, 2), who: '林知夏', outcome: null, ...fields
})

const waitsFor = (name: string) => ({
  note: '', updatedAt: at(14, 48), source: 'waiting_subordinate' as const, waitingOnKind: 'subordinate' as const, waitingOnName: name
})

export function saleMatter(fields: Partial<PelagoMatterDetails> = {}): PelagoMatterDetails {
  const task = fixtureTask()
  return {
    ref: { kind: 'task', id: 'D-root' }, kind: 'task', scheduleId: null, title: task.title, asked: task.body, givenBy: null,
    holder: { botId: 'lin', name: '林知夏', sessionId: 'chat-lin' }, startedAt: at(14, 0), endedAt: null,
    state: 'needs_owner', othersRunning: 1,
    ownerWaits: { tasks: [], sheets: [fixtureSheet()], questions: [], schedules: [], workflows: [] },
    waits: [],
    parts: [
      fixturePart({ progress: waitsFor('叶青, 何川') }),
      fixturePart({ id: 'D-sums', title: '核算活动成本', level: 1, who: '宋词', botId: 'song', status: 'accepted' }),
      fixturePart({
        id: 'D-post', title: '写推文并发布', level: 1, who: '叶青', botId: 'ye',
        progress: { note: '', updatedAt: at(14, 48), source: 'waiting_approval', waitingOnKind: 'approval' }
      }),
      fixturePart({
        id: 'D-cups', title: '向三家供应商询价纸杯', level: 1, who: '何川', botId: 'he',
        progress: { note: '正在整理第二家的报价', updatedAt: at(15, 0), source: 'explicit' }
      })
    ],
    events: [
      fixtureEvent({ kind: 'handed_on', at: at(14, 3), to: '宋词', title: '核算活动成本', count: 3, receivers: ['宋词', '叶青', '何川'] }),
      fixtureEvent({
        kind: 'handed_in', at: at(14, 20), who: '宋词', title: '核算活动成本', files: ['活动成本.xlsx'], outcome: 'yes'
      }),
      fixtureEvent({
        kind: 'question', at: at(14, 31), who: '叶青', to: '林知夏', title: '标题用“新年第一杯”还是“元旦特惠”？',
        note: '用“新年第一杯”', outcome: 'yes'
      }),
      fixtureEvent({ kind: 'instructed', at: at(14, 36), who: null, note: '结尾写上门店地址。' }),
      fixtureEvent({ kind: 'sheet', at: at(14, 48), who: '叶青', outcome: 'open', sheet: fixtureSheet() })
    ],
    files: [
      { name: '活动成本.xlsx', path: 'D:\\cafe\\活动成本.xlsx', artifactId: null, who: '宋词' },
      { name: '元旦推文.docx', path: 'D:\\cafe\\元旦推文.docx', artifactId: null, who: '叶青' }
    ],
    cost: { usd: 0.42, isPartUnknown: true },
    result: null, task, canInstruct: true, stops: { tasks: ['D-root'], workflows: [] }, earlierRuns: null, unread: [],
    ...fields
  }
}

/** One task without parts, as nearly all are. */
export function singleMatter(fields: Partial<PelagoMatterDetails> = {}): PelagoMatterDetails {
  const title = '做一份春季新品提案'
  const task = fixtureTask({
    title, body: title, status: 'accepted', summary: '提案共 12 页，包含三款新品、定价和上市时间表。', settledAt: at(11, 20)
  })
  return saleMatter({
    title, asked: title, task, state: 'done', othersRunning: 0, startedAt: at(10, 40), endedAt: at(11, 20),
    ownerWaits: { tasks: [], sheets: [], questions: [], schedules: [], workflows: [] },
    parts: [fixturePart({ title, status: 'accepted' })],
    events: [fixtureEvent({ kind: 'handed_in', at: at(11, 20), files: ['春季新品提案.pptx'], outcome: 'yes' })],
    files: [{ name: '春季新品提案.pptx', path: 'D:\\cafe\\春季新品提案.pptx', artifactId: null, who: '林知夏' }],
    cost: { usd: 0.18, isPartUnknown: false }, result: { summary: task.summary!, isCorrected: false },
    canInstruct: false, stops: { tasks: [], workflows: [] }, ...fields
  })
}

/** Four levels, sixty sheets, long names, sources that failed: what must still be readable. */
export function crowdedMatter(): PelagoMatterDetails {
  const long = '把全部十二家门店去年第四季度的进货、损耗、促销和人工成本逐项核对一遍，找出每家门店差异最大的三项并说明原因'
  const sheets = Array.from({ length: 60 }, (_, n) =>
    fixtureSheet({ proposalId: `P-${n}`, summary: `修改第 ${n + 1} 家门店的台账`, targetId: `store-${n + 1}.example.com` })
  )
  const people = ['林知夏', '周牧', '顾言', '陈小满']
  return saleMatter({
    title: long,
    asked: `${long}。\n请在本周五之前给我。\n表格按门店分页。`,
    ownerWaits: {
      tasks: [], sheets, questions: [], schedules: [],
      workflows: [{ runId: 'run-1', title: '每日对账', reason: 'budget_locked', since: at(13, 0) }]
    },
    waits: [
      { kind: 'colleague', who: '何川', title: '请把十二月的进货单发给我', since: at(13, 30) },
      { kind: 'review', who: '周牧', title: long, since: at(14, 0) }
    ],
    parts: Array.from({ length: 14 }, (_, n) =>
      fixturePart({
        id: `D-${n}`, level: Math.min(n, 3 + (n % 2)), title: n % 3 === 0 ? long : `核对第 ${n} 家门店`, who: people[n % 4]!,
        status: n % 5 === 2 ? 'failed' : n % 3 === 1 ? 'submitted' : 'in_progress', error: n % 5 === 2 ? '台账文件打不开' : null
      })
    ),
    events: [
      ...Array.from({ length: 14 }, (_, n) =>
        fixtureEvent({
          id: `e-${n}`, kind: n % 4 === 2 ? 'failed' : 'handed_in', at: at(13, n), who: people[n % 4]!, title: long,
          outcome: n % 4 === 2 ? null : 'yes'
        })
      ),
      fixtureEvent({ id: 'sheets', kind: 'sheet', at: at(14, 50), who: '顾言', outcome: 'yes', count: 60, refused: 4 })
    ],
    files: Array.from({ length: 15 }, (_, n) => ({
      name: `门店核对-${n + 1}.xlsx`, path: `D:\\cafe\\门店核对-${n + 1}.xlsx`, artifactId: null, who: '顾言'
    })),
    unread: ['questions', 'costs'], cost: { usd: null, isPartUnknown: true }
  })
}

export function scheduleMatter(): PelagoMatterDetails {
  return singleMatter({
    ref: { kind: 'schedule', id: 'run-9' }, kind: 'schedule', scheduleId: 'daily', title: '每日顾客评价汇总',
    asked: '每天早上汇总昨天的顾客评价，列出需要回复的。', task: null, parts: [],
    holder: { botId: 'chen', name: '陈小满', sessionId: 'chat-chen' },
    events: [fixtureEvent({ kind: 'handed_in', who: '陈小满', at: at(8, 6), files: ['评价汇总 01-01.docx'], note: '共 23 条，3 条需要回复' })],
    result: { summary: '共 23 条评价，3 条需要回复，已列在表格最上面。', isCorrected: false },
    startedAt: at(8, 0), endedAt: at(8, 6), earlierRuns: { checked: 3, fine: 3 }
  })
}

export function fixtureQuestion(): PelagoDelegationQuestionRecord {
  return {
    questionId: 'Q-1', direction: 'upward', sourceKind: 'delegation', delegationId: 'D-root', pipelineRunId: null,
    pipelineStepId: null, taskTitle: '元旦促销方案', askerBotId: 'lin', askerSessionId: 'chat-lin',
    questionText: '新店的店名是什么？定下来以后我才能写标语。', questionNorm: '', options: [], readExternalContent: false,
    currentTargetBotId: null, currentTargetSessionId: null, currentDelegationId: null, originOwnerSessionId: null, hopChain: [],
    targetAssignedAt: at(14, 50), ownerNotifiedAt: at(14, 50), status: 'open', answerText: null, answeredByBotId: null,
    answeredAt: null, answerDeliveredAt: null, answerReadExternalContent: false, closeReason: null, createdAt: at(14, 50),
    updatedAt: at(14, 50)
  }
}

/** A run that stopped for a yes on its way, and brought forth a text. */
export function workflowMatter(): PelagoMatterDetails {
  return singleMatter({
    ref: { kind: 'workflow', id: 'run-3' }, kind: 'workflow', title: '每日开店问候', asked: null, task: null, holder: null, parts: [],
    events: [
      fixtureEvent({
        kind: 'sheet', who: '每日开店问候', at: at(9, 1), outcome: 'yes',
        sheet: fixtureSheet({
          action: 'pipeline.gate_approval', actorBotName: '每日开店问候', summary: '确认',
          payloadJson: JSON.stringify({ title: '问候语可以发布吗？', prompt: '', pausedReason: 'human_approval' })
        })
      }),
      fixtureEvent({ kind: 'step', who: '林知夏', at: at(9, 4), title: '写问候语', outcome: 'yes' })
    ],
    result: {
      summary: [
        '今天的开店问候语：', '**元旦快乐！新年第一杯咖啡，我们在店里等您。**', '备选两句：',
        '- 新年新气象，第一杯我们请。', '- 早安，今天也要暖暖的。', '三句都不超过二十个字，可以直接发到朋友圈。'
      ].join('\n\n'),
      isCorrected: false
    },
    files: [], startedAt: at(9, 0), endedAt: at(9, 4), earlierRuns: { checked: 3, fine: 3 }
  })
}

/** One part failed and its manager gave it to somebody else: nothing waits, and the failure still stands there. */
export function handedOnAgainMatter(): PelagoMatterDetails {
  const title = '后台统计三个月的杯数'
  return saleMatter({
    title: '杯数统计', state: 'running', othersRunning: 0,
    asked: '让叶青把 NX4-tick.py 放在共享交付文件夹里运行十分钟，输出写到 tick-dd1.txt and tick-dd1-sub.txt，跑完以后把两个文件的行数告诉我。你不用等她，安排好以后先把“已安排”作为结果交给我。',
    ownerWaits: { tasks: [], sheets: [], questions: [], schedules: [], workflows: [] },
    parts: [
      fixturePart({ title: '杯数统计', progress: waitsFor('何川') }),
      fixturePart({ id: 'D-a', title, level: 1, who: '叶青', botId: 'ye', status: 'failed', error: '账号已没有额度' }),
      fixturePart({ id: 'D-b', title, level: 1, who: '何川', botId: 'he' })
    ],
    events: [
      fixtureEvent({ kind: 'handed_on', at: at(14, 9), to: '叶青', title }),
      fixtureEvent({ kind: 'failed', at: at(14, 10), who: '叶青', title, note: '账号已没有额度' }),
      fixtureEvent({ kind: 'handed_on', at: at(14, 10), to: '何川', title })
    ],
    files: []
  })
}
