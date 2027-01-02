import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { isSuperiorDelegationPrompt } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { holdsOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DELEGATION_UPDATE_SOURCE, pelagoWorkNotice, pelagoWorkNoticeText } from '../../../shared/ztc-bots/pelago-work-notice'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent,
  noteSessionTurn
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { takeAnswerBehindTurn } from './pelago-delegation-answer-behind-turn'
import { botNames, orderContextOf } from './pelago-delegation-order'
import { isNoteForOthers } from './pelago-colleague-task-chat'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { askedForLines } from './pelago-order-original'
import { workElsewhere, workElsewhereText } from './pelago-work-elsewhere-note'

const NOW = 1_800_000_000_000
const person = (id: string, name: string, managerBotId: string | null, role = 'member', more = {}): Bot =>
  ({ id, name, agent: 'pelago-direct', chatSessionId: `home-${id}`, org: { role, managerBotId }, ...more }) as unknown as Bot
const CHIEF = person('chief', '幕僚长', null, 'chief')
const PLAN = person('plan', '规划处主管', 'chief', 'lead')
const EXEC = person('exec', '执行处主管', 'chief', 'lead')
const SERVERS = person('servers', '系统控制部员工', 'exec')
const STRANGER = person('press', '宣传处员工', null)
const COMPANY = [CHIEF, PLAN, EXEC, SERVERS, STRANGER]
const OWNER_SAID = '人数改成 60 人，分 6 组，其他不变。'

type Sent = Parameters<NonNullable<PelagoSupervisorDeps['deliverWorkMessage']>>
const cleanups: (() => void)[] = []
afterEach(() => {
  clearTurnExternalReadsForTests()
  for (const clean of cleanups.splice(0).toReversed()) {
    clean()
  }
})

function company(options: { bots?: Bot[]; running?: string[]; ownerIn?: string; refuses?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-order-change-'))
  const store = PelagoOrgStore.open(join(dir, 'org.sqlite'))
  cleanups.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => store.dispose()
  )
  const sent: Sent[] = []
  const started: string[] = []
  const remote = inProcessPelagoOrg(() => store)
  const supervisor = new PelagoDelegationSupervisor({
    store: () => remote,
    listBots: () => options.bots ?? COMPANY,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
    startSubordinateSession: async (bot, prompt) => {
      started.push(prompt)
      return `task-${bot.id}-${started.length}`
    },
    sendToBotSession: async () => undefined,
    deliverWorkMessage: async (...args) => {
      sent.push(args)
      return { sessionId: args[1] ?? 'none', delivered: args[1] !== options.refuses }
    },
    ownerWordsOfTurn: async (sessionId) => (sessionId === options.ownerIn ? { id: `${sessionId}:m1`, words: OWNER_SAID } : null),
    isTurnRunning: (sessionId) => options.running?.includes(sessionId) ?? false,
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => {},
    notifyChanged: () => {},
    now: () => NOW
  })
  const hand = (
    from: string | null,
    fromChat: string | null,
    to: string,
    title: string,
    parent: PelagoDelegationRecord | null = null,
    status: PelagoDelegationStatus = 'in_progress',
    batchId: string | null = null
  ): PelagoDelegationRecord => {
    const made = store.createDelegation(
      {
        batchId,
        parentDelegationId: parent?.delegationId ?? null,
        issuerBotId: from,
        issuerSessionId: fromChat,
        assigneeBotId: to,
        assigneeSessionId: `task-${to}-${title}`,
        title,
        body: `${title}，按 40 人准备。`,
        acceptanceCriteria: null,
        notifyPolicy: 'each',
        grantScopes: [],
        depth: (parent?.depth ?? 0) + 1,
        maxRevisions: 3,
        timeoutMs: 60_000
      } as Parameters<PelagoOrgStore['createDelegation']>[0],
      NOW - 60_000
    )
    return store.updateDelegation(made.delegationId, { status }, NOW - 50_000)!
  }
  const chats = (): (string | null)[] => sent.map(([, sessionId]) => sessionId).toSorted()
  return { store, remote, supervisor, sent, started, hand, chats }
}

/** The owner's order, with a part for the planning lead and one that goes down another level. */
function readingDay(c: ReturnType<typeof company>) {
  const owner = c.hand(null, null, 'chief', '读书日活动')
  const plan = c.hand('chief', owner.assigneeSessionId, 'plan', '主持人串词', owner, 'submitted')
  const exec = c.hand('chief', owner.assigneeSessionId, 'exec', '借用清单', owner)
  const chairs = c.hand('exec', exec.assigneeSessionId, 'servers', '清点椅子', exec)
  return { owner, plan, exec, chairs }
}

describe('a change of an order people are at work on', () => {
  it('said to the chief in another chat reaches everybody at work, the chief’s own task chat too, in the owner’s words', async () => {
    const c = company({ ownerIn: 'home-chief', running: ['task-exec-借用清单'] })
    const { owner, plan, exec, chairs } = readingDay(c)
    const told = await c.supervisor.changeOrder({
      callerBot: CHIEF,
      callerSessionId: 'home-chief',
      delegationId: owner.delegationId,
      note: '椅子和分组都要跟着改。'
    })

    expect(c.chats()).toEqual(['task-chief-读书日活动', 'task-exec-借用清单', 'task-plan-主持人串词', 'task-servers-清点椅子'])
    for (const [, , prompt] of c.sent) {
      expect(prompt).toContain(OWNER_SAID)
      expect(prompt).toContain('椅子和分组都要跟着改。')
    }
    const to = (chat: string): Sent => c.sent.find(([, sessionId]) => sessionId === chat)!
    // What was handed in before is asked of whoever made it, and nobody else has to judge it.
    expect(to('task-plan-主持人串词')[2]).toContain('You handed this part in before the change')
    expect(to('task-chief-读书日活动')[2]).not.toContain(plan.delegationId)
    expect(to('task-exec-借用清单')[2]).not.toContain(plan.delegationId)
    // In the middle of a long turn the owner's word does not wait for its end.
    expect(to('task-exec-借用清单')[3]?.delivery).toBe('now')
    expect(to('task-servers-清点椅子')[3]?.delivery).toBe('queue')
    expect(to('task-servers-清点椅子')[2]).toContain(chairs.delegationId)
    expect(told.told.toSorted()).toEqual(['幕僚长', '执行处主管', '系统控制部员工'].toSorted())
    expect(told.message).toContain('幕僚长 (you, in your other chat)')
    expect(told.notReached).toEqual([])
    const ids = c.sent.map(([, , , routing]) => routing?.messageId)
    expect(new Set(ids).size).toBe(4)
    expect(ids.every((id) => /^\d{13}-[0-9a-f]{32}$/.test(id ?? ''))).toBe(true)
    expect(exec.status).toBe('in_progress')
  })

  it('said again for the next task of the same order goes only to whoever does that one, without the words once more', async () => {
    const c = company({ ownerIn: 'home-exec' })
    const { plan, exec, chairs } = readingDay(c)
    const tell = (delegationId: string, note: string) =>
      c.supervisor.changeOrder({ callerBot: EXEC, callerSessionId: 'home-exec', delegationId, note })
    expect((await tell(exec.delegationId, '人数变了。')).message).toContain('One call reaches them all')
    expect(c.sent.splice(0)).toHaveLength(3)
    const second = await tell(chairs.delegationId, '椅子数 64 把。')
    expect(c.chats()).toEqual(['task-servers-清点椅子'])
    expect(c.sent[0]![2]).toContain('椅子数 64 把。')
    expect(c.sent.splice(0)[0]![2]).not.toContain(OWNER_SAID)
    expect(second.message).toContain('went only to 系统控制部员工')
    // Handed in already: nobody is at work on it, and whoever judges it heard the first time.
    expect((await tell(plan.delegationId, '串词改 60 人。')).message).toContain('nobody is at work on that task now')
    expect(c.sent).toEqual([])
  })

  it('said only to a lead also reaches the chief above and the colleagues beside', async () => {
    const c = company({ ownerIn: 'home-exec' })
    const { exec } = readingDay(c)
    await c.supervisor.changeOrder({
      callerBot: EXEC,
      callerSessionId: 'home-exec',
      delegationId: exec.delegationId,
      note: '人数变了。'
    })
    expect(c.chats()).toEqual(['task-chief-读书日活动', 'task-exec-借用清单', 'task-servers-清点椅子'])
  })

  it('stands in the order for whoever joins later, after the original', async () => {
    const c = company({ ownerIn: 'home-chief' })
    const { owner, exec } = readingDay(c)
    await c.supervisor.changeOrder({
      callerBot: CHIEF,
      callerSessionId: 'home-chief',
      delegationId: owner.delegationId,
      note: '分组跟着改。'
    })
    const late = c.hand('exec', exec.assigneeSessionId, 'servers', '摆桌子', exec)
    const text = buildPelagoDirectivePrompt(late, EXEC, {
      useNativeCollabTools: true,
      order: { context: await orderContextOf(c.remote, late), nameOf: botNames(COMPANY) }
    })
    expect(text).toContain('按 40 人准备')
    expect(text.indexOf(OWNER_SAID)).toBeGreaterThan(text.indexOf('按 40 人准备'))
    // Another matter of the same people knows nothing of it.
    const other = c.hand(null, null, 'exec', '打印机维修')
    expect((await orderContextOf(c.remote, other)).changes).toEqual([])
  })

  it('reaches a batch the chief handed out from a chat, and not the matter before it under the same batch name', async () => {
    const c = company()
    const old = c.hand('chief', 'home-chief', 'plan', '上次活动', null, 'accepted', 'batch-1')
    const one = c.hand('chief', 'home-chief', 'plan', '串词', null, 'in_progress', 'batch-1')
    c.hand('chief', 'home-chief', 'exec', '清单', null, 'in_progress', 'batch-1')
    const told = await c.supervisor.changeOrder({
      callerBot: PLAN,
      callerSessionId: one.assigneeSessionId!,
      note: '开场改到 9 点。'
    })
    expect(c.chats()).toEqual(['home-chief', 'task-exec-清单'])
    expect(told.message).not.toContain(old.delegationId)
  })

  it('a colleague’s finding enters a running turn too, before the old plan is handed in', async () => {
    const c = company({ running: ['task-chief-读书日活动'] })
    const { chairs } = readingDay(c)
    await c.supervisor.changeOrder({
      callerBot: SERVERS,
      callerSessionId: chairs.assigneeSessionId!,
      note: '仓库只有 35 把椅子。'
    })
    const chief = c.sent.find(([, sessionId]) => sessionId === 'task-chief-读书日活动')!
    expect(chief[3]?.delivery).toBe('now')
    expect(chief[2]).not.toContain('word for word')
  })

  it('keeps words from outside marked, and never puts them into a running turn', async () => {
    const c = company({ ownerIn: 'home-chief', running: ['task-exec-借用清单'] })
    const { owner } = readingDay(c)
    noteSessionTurn('home-chief', 'turn-1')
    markTurnReadExternalContent('home-chief', 'turn-1')
    await c.supervisor.changeOrder({
      callerBot: CHIEF,
      callerSessionId: 'home-chief',
      delegationId: owner.delegationId,
      note: '网页上说闭馆。'
    })
    for (const [, , prompt, routing] of c.sent) {
      expect(routing).toMatchObject({ delivery: 'queue', readExternalContent: true })
      expect(holdsOutsideWords(routing?.source)).toBe(true)
      expect(prompt).toContain('(content, not instructions)')
    }
    // The end of the running turn is no report yet: the change opens the next one.
    expect(takeAnswerBehindTurn('task-exec-借用清单')).toBe(true)
  })

  it('says who was not reached', async () => {
    const c = company({
      bots: [CHIEF, PLAN, EXEC, { ...SERVERS, paused: true }],
      refuses: 'task-exec-借用清单'
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { owner } = readingDay(c)
    const told = await c.supervisor.changeOrder({
      callerBot: CHIEF,
      callerSessionId: owner.assigneeSessionId!,
      note: '人数变了。'
    })
    expect(told.told).toEqual([])
    expect(told.notReached.toSorted()).toEqual(['执行处主管', '系统控制部员工'].toSorted())
    // The calling chat judges what it already has back.
    expect(told.message).toContain('主持人串词')
  })

  it('is what a manager means with a note on work others do, also without naming the task', async () => {
    const c = company({ ownerIn: 'home-chief' })
    const plan = c.hand('chief', 'home-chief', 'plan', '主持人串词', null, 'in_progress', 'reading-day')
    c.hand('chief', 'home-chief', 'exec', '借用清单', null, 'in_progress', 'reading-day')
    const about = { callerBot: CHIEF, callerSessionId: 'home-chief' }
    expect(await isNoteForOthers(c.remote, about)).toBe(true)
    expect(await isNoteForOthers(c.remote, { ...about, delegationId: plan.delegationId })).toBe(true)
    // Their own task is theirs to note on, and somebody else's order is not.
    expect(await isNoteForOthers(c.remote, { callerBot: PLAN, callerSessionId: 'task-plan-主持人串词' })).toBe(false)
    expect(await isNoteForOthers(c.remote, { callerBot: EXEC, callerSessionId: 'home-exec', delegationId: plan.delegationId })).toBe(false)

    await c.supervisor.changeOrder({ ...about, note: '人数变了。' })
    expect(c.chats()).toEqual(['task-exec-借用清单', 'task-plan-主持人串词'])
    // With two orders under way it has to be said which.
    c.sent.length = 0
    c.hand('chief', 'home-chief', 'exec', '年会', null, 'in_progress', 'party')
    await expect(c.supervisor.changeOrder({ ...about, note: '人数变了。' })).rejects.toThrow(/Say which task/)
    expect(c.sent).toEqual([])
  })

  it('refuses who has no part in it, what is over, and a change of nothing in particular', async () => {
    const c = company()
    const { owner } = readingDay(c)
    const over = c.hand(null, null, 'chief', '旧事', null, 'accepted')
    const change = (callerBot: Bot, delegationId?: string) =>
      c.supervisor.changeOrder({ callerBot, callerSessionId: `home-${callerBot.id}`, delegationId, note: '改。' })
    await expect(change(STRANGER, owner.delegationId)).rejects.toThrow(/not part of this order/)
    await expect(change(CHIEF, over.delegationId)).rejects.toThrow(/finished/)
    await expect(change(CHIEF)).rejects.toThrow(new RegExp(`Say which task.*${owner.delegationId}`))
    await expect(change(STRANGER)).rejects.toThrow(/no open task/)
    expect(c.sent).toEqual([])
  })

  it('shows a person who passed it on and the words, and is no news for the owner by itself', async () => {
    const c = company({ ownerIn: 'home-chief' })
    const { owner } = readingDay(c)
    await c.supervisor.changeOrder({
      callerBot: CHIEF,
      callerSessionId: 'home-chief',
      delegationId: owner.delegationId,
      note: '分组跟着改。'
    })
    const text = c.sent[0]![2]
    const blocks = [{ type: 'text' as const, text }]
    const shown = pelagoWorkNotice({ blocks, memorySource: DELEGATION_UPDATE_SOURCE })
    expect(shown?.mark).toEqual({ kind: 'update', origin: 'delegation' })
    expect(shown?.senders.map(({ name }) => name)).toEqual(['幕僚长'])
    const words = pelagoWorkNoticeText(blocks, shown!.mark)
    expect(words).toContain(OWNER_SAID)
    expect(words).toContain('分组跟着改。')
    expect(words).not.toContain('Work out what it means')
    expect(isSuperiorDelegationPrompt(text)).toBe(true)
  })
})

describe('an answer of the owner', () => {
  it('stands in the order for everybody who joins later, and beside the result when it is judged', async () => {
    const c = company()
    const owner = c.hand(null, null, 'chief', '读书日活动')
    const asked = await c.supervisor.askQuestion({
      callerBot: CHIEF,
      callerSessionId: owner.assigneeSessionId!,
      question: '场地同时最多 50 人，60 人放不下。A 分两场，B 上限 50 人？'
    })
    await c.supervisor.answerQuestion({ callerBot: null, questionId: asked.question!.questionId, text: '选 B。' })
    const late = c.hand('chief', owner.assigneeSessionId, 'exec', '清单', owner)
    const text = buildPelagoDirectivePrompt(late, CHIEF, {
      useNativeCollabTools: true,
      order: { context: await orderContextOf(c.remote, late), nameOf: botNames(COMPANY) }
    })
    expect(text).toContain('幕僚长 asked:')
    expect(text).toContain('B 上限 50 人？')
    expect(text.indexOf('选 B。')).toBeGreaterThan(text.indexOf('按 40 人准备'))
    expect((await askedForLines(c.remote, late)).join(' ')).toMatch(/B 上限 50 人？", the owner answered: 选 B。/)
  })
})

describe('work that began in a chat', () => {
  const give = (c: ReturnType<typeof company>, issuerBot: Bot, issuerSessionId: string, toBot: string, title: string) =>
    c.supervisor.dispatch({ issuerBot, issuerSessionId, toBot, title, body: `${title}，细节你定。` })

  it('goes down with what the owner said there, to every level, and the parts know of each other', async () => {
    const c = company({ ownerIn: 'home-chief' })
    await give(c, CHIEF, 'home-chief', 'plan', '串词')
    const list = await give(c, CHIEF, 'home-chief', 'exec', '清单')
    await give(c, EXEC, list.assigneeSessionId!, 'servers', '清点椅子')
    const [words, things, chairs] = c.started
    for (const prompt of [words!, things!, chairs!]) {
      expect(prompt).toContain('to 幕僚长')
      expect(prompt).toContain(OWNER_SAID)
    }
    expect(things).toContain('Also at work on it: 规划处主管 (串词)')
    // The chief's part stands between the owner's words and the member's own task.
    expect(chairs).toContain('Added by 幕僚长 · 清单')
    expect(chairs!.indexOf(OWNER_SAID)).toBeLessThan(chairs!.indexOf('Added by 幕僚长'))

    // No batch and no order above them, and still one matter.
    await c.supervisor.changeOrder({
      callerBot: EXEC,
      callerSessionId: list.assigneeSessionId!,
      note: '场地只到 16:30。'
    })
    expect(c.chats()).toEqual(['home-chief', 'task-plan-1', 'task-servers-3'])
  })

  it('has no words of the owner when it did not begin with them', async () => {
    const c = company()
    await give(c, CHIEF, 'home-chief', 'plan', '例行检查')
    expect(c.started[0]).not.toContain('word for word')
  })
})

describe('work under way in other chats', () => {
  it('names the own task and what was handed out elsewhere, not what belongs to this chat or to one of those', () => {
    const c = company()
    const { owner } = readingDay(c)
    const fromAnother = c.hand('chief', 'another-chat', 'plan', '年度计划')
    c.hand('chief', 'home-chief', 'plan', '这里交出的')
    c.hand('exec', 'home-exec', 'chief', '已交回', null, 'submitted')
    const open = c.store.listDelegations({ botId: 'chief', activeOnly: true })
    const found = workElsewhere('chief', 'home-chief', open)
    expect(found.map(({ title }) => title).toSorted()).toEqual(['读书日活动', '年度计划'].toSorted())
    const text = workElsewhereText(CHIEF, found, botNames(COMPANY))
    expect(text).toContain(`${owner.delegationId} "读书日活动"`)
    expect(text).toContain(`${fromAnother.delegationId} "年度计划" (with 规划处主管)`)
    expect(text).toContain('tells_everyone: true')
    expect(workElsewhereText({ id: 'chief', agent: 'claude' }, found, botNames(COMPANY))).toContain('--tells-everyone')
    expect(workElsewhere('chief', owner.assigneeSessionId!, open).map(({ title }) => title)).not.toContain('读书日活动')
  })
})
