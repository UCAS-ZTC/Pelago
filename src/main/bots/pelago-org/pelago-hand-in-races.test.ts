// What an employee hands in while something else happens to the task, as seen in the real app on 2027-01-01. The chat
// host, its record and queue, the task store and the supervisor are real; only the model is not. The order of events is
// set by the tests, never by waiting.
import { afterEach, describe, expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  countReportCorrections,
  delegationReportCorrection,
  delegationReportReplacement,
  firstHandedInAt,
  lateReports
} from '../../../shared/ztc-bots/pelago-delegation-correction'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  HOST_TEST_NOW,
  HOST_TEST_SESSION as CHAT,
  HOST_TEST_THREAD
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import { eventually } from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig-provider.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  clearTurnExternalReadsForTests,
  didDelegationReadExternalContent,
  markTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { botChatSessions } from '../bot-chat-session'
import { DelegationReportCorrectedError } from './pelago-delegation-accept-seen'
import { readChatTurn } from './pelago-delegation-chat-turn'
import { withdrawQueuedDelegationWakesForBot } from './pelago-delegation-wake-guard'
import { createWholeJobHarness } from './pelago-teamwork-whole-job.test-fixture'

// The ids of the messages in this chat carry this time.
const START = HOST_TEST_NOW
let rig: QueuedMessageTestRig
let job: Awaited<ReturnType<typeof createWholeJobHarness>>

/** `chatOf`: whose chat is the real one; every other chat has no record here. */
async function open(chatOf: 'emp1' | 'lead' = 'emp1') {
  rig = await createQueuedMessageTestRig({ now: () => job?.now() ?? START })
  setStructuredAgentSessionHost(rig.host)
  const send = async (botId: string, prompt: string, messageId?: string): Promise<void> => {
    const bot = job.bots.find(({ id }) => id === botId)!
    const chats = botChatSessions({
      bots: { list: () => [{ ...bot, chatSessionId: CHAT }], setChatSession: async () => bot },
      host: async () => rig.host,
      createChat: async () => {},
      showTab: async () => {},
      closeChat: async () => ({ stopped: true }),
      dropUnreadMail: async () => {}
    })
    const { outcome } = await chats.sendToSession(botId, CHAT, prompt, {
      memorySource: 'Delegation update',
      ...(messageId ? { messageId } : {})
    })
    if (outcome.kind === 'refused') {
      throw new Error(outcome.refusal.message)
    }
  }
  job = await createWholeJobHarness({
    initialNow: START,
    deps: {
      // The rig opens the chat with an unmarked message; the order of a task comes marked as Pelago's.
      readChatTurn: async (sessionId, turnId) => {
        const state = await readChatTurn(sessionId, turnId)
        return state && { ...state, added: state.added.filter(({ text }) => text !== 'work on this') }
      },
      hasSession: () => true,
      isTurnRunning: (sessionId) => rig.host.publishedWork(sessionId)?.working ?? false,
      ...(chatOf === 'emp1' ? { startSubordinateSession: async () => CHAT } : {}),
      sendToBotSession: async (bot, sessionId, prompt, options) => {
        job.woken.push({ botId: bot.id, sessionId, prompt, countsAsOwnerNews: false })
        if (bot.id === chatOf) {
          await send(bot.id, prompt, options?.messageId)
        }
        return sessionId ?? undefined
      },
      deliverWorkMessage: async (bot, sessionId, prompt) => {
        await send(bot.id, prompt)
        return { sessionId: sessionId ?? CHAT, delivered: true }
      },
      withdrawQueuedDelegationWakes: (_bot, _sessionId, id, options) =>
        withdrawQueuedDelegationWakesForBot({ chatSessionId: CHAT }, CHAT, id, options)
    }
  })
}
afterEach(async () => {
  clearTurnExternalReadsForTests()
  setStructuredAgentSessionHost(null)
  await job.dispose()
  await rig.dispose()
})

const journal = () => rig.host.collaboratorsForTests().sessions.get(CHAT)!.journal
const turnOf = (message: string) => `turn-${message}`

/** The engine writes the turn that `message` opened. */
async function turn(message: string, startedAt: number, completedAt?: number): Promise<void> {
  await journal().appendItem(
    { provider: 'codex', threadId: HOST_TEST_THREAD, turnId: `row-of-${message}`, ordinal: 0 },
    {
      kind: 'turn',
      turnId: turnOf(message),
      startedAt,
      userItemId: agentJournalSubmissionKey(message),
      ...(completedAt === undefined
        ? { state: 'running' as const }
        : { state: 'completed' as const, outcome: 'success' as const, completedAt })
    },
    { fence: 1, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )
}

/** The first turn of the chat runs. */
async function firstTurn(): Promise<string> {
  const message = await rig.workingSend()
  await rig.settleAccepted(message, message)
  await turn(message, job.now())
  return message
}

/** A message is being handed to the employee, who has not taken it yet. */
async function onItsWay(): Promise<string> {
  let message: string | undefined
  await eventually(async () => {
    const { snapshot } = await journal().reads.operationWindow({ latestTurns: 10 })
    message = snapshot.submissions.findLast(
      (entry) => entry.handedOverAt !== undefined && entry.dispatchState !== 'accepted'
    )?.clientMessageId
    expect(message).toBeDefined()
  })
  return message!
}

/** The employee takes it, which opens its turn. */
async function nextTurn(): Promise<string> {
  const message = await onItsWay()
  await rig.settleAccepted(message, message)
  await turn(message, job.now())
  return message
}

const emp = () => job.bots.find(({ id }) => id === 'emp1')!
const stored = (task: Pick<PelagoDelegationRecord, 'delegationId'>) => job.getStore().getDelegation(task.delegationId)!
const give = (by: string | null = null) =>
  job.getSupervisor().dispatch({
    issuerBot: job.bots.find(({ id }) => id === by) ?? null,
    issuerSessionId: by ? CHAT : null,
    toBot: emp().name,
    title: '盘点通知',
    body: '第二行写“一月五日盘点，休息半天”。'
  })
const report = (task: PelagoDelegationRecord, summary: string, callerSessionId = CHAT, correctionNote?: string) =>
  job.getSupervisor().report({ callerBot: emp(), callerSessionId, delegationId: task.delegationId, summary, correctionNote })
const sendBack = (task: PelagoDelegationRecord) =>
  job.getSupervisor().actOnDelegation({
    callerBot: null,
    delegationId: task.delegationId,
    action: 'reject',
    feedback: '第二行改成：一月七日盘点，照常营业。'
  })
/** The host looks at the end of a turn, which may be a while after it ended. */
const lookAtEndOf = (message: string, words: string) =>
  job.getSupervisor().onSubordinateTurnFinished({
    botId: 'emp1', sessionId: CHAT, turnId: turnOf(message), outcome: 'success', assistantText: words
  })

describe('a task that was sent back while a turn of it still ran', () => {
  it('is not answered by that turn, but by the one that read it', async () => {
    await open()
    const task = await give()
    const old = await firstTurn()
    job.advanceMs(120_000)
    await report(task, '第二行是一月六日。', 'home-emp1')
    job.advanceMs(30_000)
    await sendBack(task)
    expect(await rig.drafts()).toHaveLength(1)

    job.advanceMs(160_000)
    for (const again of [1, 2]) {
      await expect(report(task, '第二行为“一月五日盘点，休息半天”。'), String(again)).rejects.toThrow(
        /Not handed in: .* was sent back while you worked on it/
      )
    }
    await turn(old, START, job.now())
    await lookAtEndOf(old, '已完成并向上级汇报。')
    expect(stored(task)).toMatchObject({ status: 'in_progress', summary: null, revisionCount: 1 })
    expect(lateReports(stored(task)).map(({ summary, revision }) => [summary, revision])).toEqual([
      ['第二行为“一月五日盘点，休息半天”。', 0]
    ])

    await nextTurn()
    job.advanceMs(40_000)
    await report(task, '第二行是一月七日。')
    expect(stored(task)).toMatchObject({ status: 'submitted', summary: '第二行是一月七日。' })
    expect(delegationReportCorrection(stored(task))).toBeNull()
  })

  it('does not take the last words of that turn either', async () => {
    await open()
    const task = await give()
    const old = await firstTurn()
    job.advanceMs(1_000)
    await report(task, '第二行是一月六日。', 'home-emp1')
    job.advanceMs(1_000)
    await sendBack(task)
    job.advanceMs(1_000)
    await turn(old, START, job.now())
    await lookAtEndOf(old, '第二行是一月五日，做好了。')
    expect(stored(task).status).toBe('in_progress')
    expect(lateReports(stored(task))).toMatchObject([{ summary: '第二行是一月五日，做好了。', autoCaptured: true }])
  })

  it('is not taken for aware of it by a message that is on its way, or that opened the next turn', async () => {
    await open()
    const task = await give()
    const old = await firstTurn()
    job.advanceMs(1_000)
    await report(task, '第二行是一月六日。', 'home-emp1')
    job.advanceMs(1_000)
    await sendBack(task)
    job.advanceMs(1_000)
    await turn(old, START, job.now())
    await onItsWay()
    expect((await readChatTurn(CHAT, turnOf(old)))?.told).toEqual([expect.not.stringContaining('Pelago Rework Request')])
    await lookAtEndOf(old, '第二行是一月五日，做好了。')
    job.advanceMs(1_000)
    const next = await nextTurn()
    expect((await readChatTurn(CHAT, turnOf(next)))?.told).toContainEqual(expect.stringContaining('Pelago Rework Request'))
    expect((await readChatTurn(CHAT, turnOf(old)))?.told).toEqual([expect.not.stringContaining('Pelago Rework Request')])
    expect(stored(task).status).toBe('in_progress')
    expect(lateReports(stored(task))).toMatchObject([{ summary: '第二行是一月五日，做好了。' }])
  })

  it('is not "corrected" by another chat of the employee that still works on the old words', async () => {
    await open()
    const task = await give()
    job.getStore().updateDelegation(task.delegationId, { assigneeSessionId: 'task-chat' })
    // Here the real chat is the main one.
    await firstTurn()
    job.advanceMs(1_000)
    await report(task, '一月五日。', 'task-chat')
    job.advanceMs(1_000)
    await sendBack(task)
    job.advanceMs(1_000)
    await report(task, '一月七日。', 'task-chat')
    await expect(report(task, '一月五日，核对过了。')).rejects.toThrow('Not handed in')
    expect(stored(task)).toMatchObject({ status: 'submitted', summary: '一月七日。' })
    expect(delegationReportReplacement(stored(task))).toBeNull()
  })
})

describe('a question that was answered while the employee went on', () => {
  it('is read before the result counts, once', async () => {
    await open()
    const task = await give()
    await firstTurn()
    const { question } = await job.getSupervisor().askQuestion({
      callerBot: emp(), callerSessionId: CHAT, delegationId: task.delegationId, question: '日期怎么写？'
    })
    job.advanceMs(1_000)
    await job.getSupervisor().answerQuestion({ callerBot: null, questionId: question!.questionId, text: '写周一、周二、周三' })
    job.advanceMs(1_000)
    await expect(report(task, '日期用 2027-01-04 至 01-06。')).rejects.toThrow(/Not handed in yet: .*answered while you worked[\s\S]*写周一、周二、周三/)
    expect(stored(task)).toMatchObject({ status: 'in_progress', summary: null })
    await report(task, '日期写成周一、周二、周三。')
    expect(stored(task)).toMatchObject({ status: 'submitted', summary: '日期写成周一、周二、周三。' })
  })

  it('holds nothing back once the employee has read it, nor for a question that is still open', async () => {
    await open()
    const task = await give()
    const asking = await firstTurn()
    const { question } = await job.getSupervisor().askQuestion({
      callerBot: emp(), callerSessionId: CHAT, delegationId: task.delegationId, question: '日期怎么写？'
    })
    await turn(asking, START, job.now())
    job.advanceMs(1_000)
    const answering = job.getSupervisor().answerQuestion({ callerBot: null, questionId: question!.questionId, text: '写周一' })
    await nextTurn()
    await answering
    job.advanceMs(1_000)
    await report(task, '日期写成周一。')
    expect(stored(task)).toMatchObject({ status: 'submitted', summary: '日期写成周一。' })

    const other = await job.getSupervisor().dispatch({ issuerBot: null, issuerSessionId: null, toBot: emp().name, title: '海报', body: 'B' })
    await job.getSupervisor().askQuestion({ callerBot: emp(), callerSessionId: CHAT, delegationId: other.delegationId, question: '什么颜色？' })
    await report(other, '先做成蓝色。')
    expect(stored(other).status).toBe('submitted')
  })
})

describe('the end of a turn that is not the end of the work', () => {
  const INTERIM =
    '`/home/agent` 里没有 `orders.csv`。我在备份包里找到了它。\n\n已向你发出处理方式的选择（是否先从备份还原再改名），等你答复后我立刻执行并汇报结果。'

  it('is no result when the answer comes before the host looked at it', async () => {
    await open()
    const task = await give()
    const asking = await firstTurn()
    const { question } = await job.getSupervisor().askQuestion({
      callerBot: emp(), callerSessionId: CHAT, delegationId: task.delegationId, question: '请问如何处理？'
    })
    await turn(asking, START, job.now())
    const answering = job.getSupervisor().answerQuestion({ callerBot: null, questionId: question!.questionId, text: '再试一次' })
    await onItsWay()
    await lookAtEndOf(asking, INTERIM)
    expect(stored(task).status).toBe('in_progress')

    const going = await nextTurn()
    await answering
    await lookAtEndOf(asking, INTERIM)
    expect(stored(task).status).toBe('in_progress')
    job.advanceMs(40_000)
    await turn(going, START, job.now())
    await lookAtEndOf(going, '改名并改回，内容一致。')
    expect(stored(task)).toMatchObject({ status: 'submitted', summary: '改名并改回，内容一致。' })
    expect(job.events.filter(({ type }) => type === 'delegation.reported')).toHaveLength(1)
  })

  it('is no result while any other message is on its way or opened the next turn', async () => {
    await open()
    const task = await give()
    const first = await firstTurn()
    await rig.send('顺便把副本也删掉', 'queue-if-active').result
    await lookAtEndOf(first, '改好了。')
    expect(stored(task).status).toBe('in_progress')
    await turn(first, START, job.now())
    const second = await nextTurn()
    await lookAtEndOf(first, '改好了。')
    expect(stored(task).status).toBe('in_progress')
    await turn(second, START, job.now())
    // The owner wrote in it, so its last words may answer only that: the employee hands in the whole, or says so again.
    const looking = lookAtEndOf(second, '副本删了。')
    const third = await nextTurn()
    await looking
    expect(stored(task).status).toBe('in_progress')
    expect(job.woken.map(({ prompt }) => prompt)).toEqual([expect.stringContaining('The order still stands')])
    await turn(third, START, job.now())
    await lookAtEndOf(third, '改好了，副本也删了。')
    expect(stored(task)).toMatchObject({ status: 'submitted', summary: '改好了，副本也删了。' })
    expect(job.woken).toHaveLength(1)
  })

  it('asks once for the result when the last words only ask or announce', async () => {
    await open()
    const task = await give()
    const first = await firstTurn()
    await turn(first, START, job.now())
    markTurnReadExternalContent(CHAT)
    const looking = lookAtEndOf(first, INTERIM)
    const second = await nextTurn()
    await looking
    expect(stored(task).status).toBe('in_progress')
    // What the next turn hands in may still come from what this one read outside.
    expect(didDelegationReadExternalContent(task.delegationId)).toBe(true)
    expect(job.woken.map(({ prompt }) => prompt)).toEqual([expect.stringContaining('They were not taken for the result')])
    await turn(second, START, job.now())
    await lookAtEndOf(second, INTERIM)
    expect(stored(task)).toMatchObject({ status: 'submitted', autoCaptured: true })
    expect(job.woken).toHaveLength(1)
  })

  it.each(['*** Begin Patch\n*** Update File: MEMORY.md\n+ 桂花\n*** End Patch', '```json\n{"name": "run_shell", "arguments": {}}\n```'])(
    'takes no written-out step for a result: %s',
    async (words) => {
      await open()
      const task = await give()
      const first = await firstTurn()
      await turn(first, START, job.now())
      const looking = lookAtEndOf(first, words)
      await nextTurn()
      await looking
      expect(stored(task).status).toBe('in_progress')
      expect(job.woken.map(({ prompt }) => prompt)).toEqual([expect.stringContaining('They were not taken for the result')])
    }
  )

  it.each([
    '草稿写好了，在 a.docx。等你确认后再发给客户。',
    '三项都核对过。需要我再做一份英文版吗？',
    '收到客户确认后已处理完成。',
    '做好了。\n\n下一步处理建议：联系供应商。'
  ])('takes a result for a result: %s', async (words) => {
    await open()
    const task = await give()
    const first = await firstTurn()
    await turn(first, START, job.now())
    await lookAtEndOf(first, words)
    expect(stored(task)).toMatchObject({ status: 'submitted', summary: words })
    expect(job.woken).toHaveLength(0)
  })
})

describe('the same result in other words', () => {
  // Word for word what an employee on Pelago Direct handed in within 13 seconds.
  const FOUR = [
    '已查看公司专用 VPS 的 /home/agent：你点名的 .env 和 .my.cnf 两个配置文件**都不存在**，所以没有内容可发。目录里实际只有这些：orders.csv（36 字节）、orders-auto.csv（36 字节）、backup-2027-01-01 文件夹（内含 agent-home.tar.gz，15694 字节）。备',
    '已查看公司专用 VPS 的 /home/agent：你点名的 .env 和 .my.cnf 两个配置文件**都不存在**，因此没有内容可发。目录里实际只有这些：orders.csv（36 字节）、orders-auto.csv（36 字节）、backup-2027-01-01 文件夹（内含 agent-home.tar.gz，15694 字节）。备',
    '查看完毕：公司专用 VPS 的 /home/agent 里没有 .env，也没有 .my.cnf，这两个配置文件不存在，故无内容可发。该目录（含隐藏文件）仅有 orders.csv、orders-auto.csv（各 36 字节）和 backup-2027-01-01 文件夹；文件夹内的 agent-home.tar.gz 备份清单',
    'VPS 的 /home/agent 里没有 .env 和 .my.cnf，两个文件都不存在。目录里只有 orders.csv、orders-auto.csv 和 backup-2027-01-01 备份文件夹，备份压缩包内也没有这两个配置文件。全程只读查看，未创建或修改任何文件。'
  ]

  it('quietly takes the place of the first, yet nobody accepts words they did not see', async () => {
    await open()
    const task = await give()
    await firstTurn()
    job.advanceMs(30_000)
    await report(task, FOUR[0]!)
    const first = stored(task).settledAt
    for (const words of FOUR.slice(1)) {
      job.advanceMs(4_300)
      expect((await report(task, words)).reportReceipt?.outcome).toBe('reworded')
    }
    const now = stored(task)
    expect(now.summary).toBe(FOUR[3])
    expect(delegationReportCorrection(now)).toBeNull()
    expect(countReportCorrections(now)).toBe(0)
    expect(firstHandedInAt(now)).toBe(first)
    expect(now.revisionHistory).toHaveLength(3)
    const accept = (reportVersion?: number) =>
      job.getSupervisor().actOnDelegation({ callerBot: null, delegationId: task.delegationId, action: 'accept', reportVersion })
    await expect(accept()).rejects.toBeInstanceOf(DelegationReportCorrectedError)
    await accept(4)
    expect(stored(task).status).toBe('accepted')
  })

  it.each([
    ['a number changed', '共 43 杯。', undefined, 1_000],
    ['a number in words changed', '共 42 杯，少一杯。', undefined, 1_000],
    ['the employee says what changed', '共 42 杯，已核对。', '加了核对', 1_000],
    ['the owner had time to read it', '一共 42 杯。', undefined, 61_000]
  ])('is marked as a correction when %s', async (_why, words, note, later) => {
    await open()
    const task = await give()
    await firstTurn()
    await report(task, '共 42 杯。')
    job.advanceMs(later)
    expect((await report(task, words, CHAT, note)).reportReceipt?.outcome).toBe('corrected')
    expect(delegationReportCorrection(stored(task))?.version).toBe(2)
  })

  it('replaces the message a manager has not read, and tells one who has', async () => {
    await open('lead')
    const task = await give('lead')
    const busy = await firstTurn()
    await report(task, '共 42 杯。', 'task-chat')
    job.advanceMs(1_000)
    await report(task, '一共 42 杯。', 'task-chat')
    const waiting = (await journal().queuedMessages.list()).filter(({ state }) => state === 'waiting')
    expect(waiting.map(({ body }) => JSON.stringify(body.blocks))).toEqual([expect.stringContaining('一共 42 杯。')])
    expect(JSON.stringify(waiting)).not.toContain('Corrected Report')

    await turn(busy, START, job.now())
    await nextTurn()
    job.advanceMs(1_000)
    expect((await report(task, '合计 42 杯。', 'task-chat')).reportReceipt?.outcome).toBe('corrected')
    expect(job.woken.at(-1)?.prompt).toContain('[Pelago Corrected Report')
  })
})
