// What Pelago hands in at the end of a turn is what the employee said last, not its talk between the steps.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { botTurnLastWords } from '../../../shared/bots/bot-turn-last-words'
import { onlyAsksOrAnnounces } from './pelago-delegation-last-words'
import { ENGINES, eventually, openMatterCompany, type MatterCompany } from './pelago-matter-stop.test-fixture'

const SLOW = { timeout: 120_000 }
let company: MatterCompany | undefined
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})

describe('the result of a task nobody reported', () => {
  it.each(ENGINES)('on %s: is the last message, whole, without what was said before the last step', SLOW, async (_name, agent) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const c = (company = await openMatterCompany(agent, { endsAsInApp: true }))
    const task = await c.handOut(null, 'nora', 'Page', 'make a page [[steps]]')
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))

    const handedIn = c.orgStore.getDelegation(task.delegationId)!
    expect(handedIn.autoCaptured).toBe(true)
    expect(handedIn.summary).toBe('The page is done.\n\nIt has one title.\nNothing else was changed.')
    // The chat itself keeps all of it.
    const said = (await c.texts(task.chat)).join('\n')
    expect(said).toContain('Let me create the page.')
    expect(said).toContain('The file is empty, I write it again.')
  })
})

const ASKED =
  '关于盘点日期，我记得您之前说过是 3 月 5 日，但这次任务要求我先问您。请问下次盘点的确切日期是哪一天？\n\n（注：我之前已交付过一份日期为 3 月 5 日的通知，先跟您确认一下。）'
const OFFERED = '菜单：桃花拿铁 28 元，青提美式 24 元。需要我再做一版吗？\n\n（注：改价格很快。）'

describe('a question at the end of a turn', () => {
  const told = async (c: MatterCompany, chat: string) => (await c.texts(chat)).filter((text) => text.includes('They were not taken for the result'))

  it.each(ENGINES)('on %s: with a remark behind it, is asked about once and not handed in', SLOW, async (_name, agent) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const c = (company = await openMatterCompany(agent, { endsAsInApp: true }))
    const task = await c.handOut(null, 'nora', 'Notice', `write a notice [[says ${encodeURIComponent(ASKED)}]]`)
    // The stand-in gives a plain answer to what it is told then, and that one is the result.
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    expect(await told(c, task.chat)).toHaveLength(1)
    expect(c.orgStore.getDelegation(task.delegationId)?.summary).toMatch(/^answer/)
  })

  it.each(ENGINES)('on %s: what answers only the owner\u2019s added words is no result of the order', SLOW, async (_name, agent) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const c = (company = await openMatterCompany(agent, { endsAsInApp: true }))
    const task = await c.handOut(null, 'nora', 'Count', 'count the cups')
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    // Still at work on the order when the owner adds something.
    c.orgStore.updateDelegation(task.delegationId, { status: 'in_progress', settledAt: null, summary: null }, Date.now())
    const gone = '文件 old.txt 已成功删除。'
    await c.ask(task.chat, `把 old.txt 也删掉。 [[says ${encodeURIComponent(gone)}]]`)
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    const asked = (await c.texts(task.chat)).filter((text) => text.startsWith('[Pelago Result Check'))
    expect(asked).toHaveLength(1)
    expect(asked[0]).toContain(gone)
    expect(asked[0]).toContain('The order still stands')
    expect(c.orgStore.getDelegation(task.delegationId)?.summary).not.toContain('old.txt')
  })

  it.each(ENGINES)('on %s: that only offers more leaves the result a result', SLOW, async (_name, agent) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const c = (company = await openMatterCompany(agent, { endsAsInApp: true }))
    const task = await c.handOut(null, 'nora', 'Menu', `write a menu [[says ${encodeURIComponent(OFFERED)}]]`)
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    expect(c.orgStore.getDelegation(task.delegationId)?.summary).toBe(OFFERED)
    expect(await told(c, task.chat)).toEqual([])
  })

  it.each([
    ASKED,
    '请问盘点是哪一天？（注：通知要写日期。）',
    '请问盘点是哪一天？\n\n谢谢！',
    '請問盤點是哪一天？（註：通知要寫日期。）',
    '请问盘点是哪一天？\n\n**备注：** 日期决定通知怎么写。\n\n期待您的回复。',
    '任务里没有写盘点日期。请问是哪一天？',
    '老板，下次盘点的具体日期是哪一天？请您告诉我，我写好通知后再发给您。',
    '请告诉我下次盘点是哪一天，我再写通知。',
    '我需要知道下次盘点的具体日期才能写好这个通知。请问下次盘点安排在哪一天？',
    '明白了，老板。我需要知道下次盘点的具体日期才能写这个通知。请问下次盘点安排在哪一天？',
    '好的！我需要先确认日期。下次盘点是几号？',
    '老板，我需要确认下次盘点的具体日期。请问下次盘点是哪一天？',
    '老板，下次盘点是哪一天？确认后我直接为您写好。',
    '老板，您能告诉我下次盘点是哪一天吗？这样我可以马上写好通知。',
    '请告诉我盘点的日期，我好修改后发给您。',
    '程序中断了，没有数到最后。\n\n1. 需要重跑吗？\n2. 还是就到这里？\n\n请给个指示，我马上按你的意思办。',
    'Which day is the stock-take? (Note: the notice needs the date.)\n\nThanks!',
    '老板，你让我写一份关于下次盘点日期的通知，但你说日期忘了写，让我先问你。\n\n请问下次盘点定在几月几号？',
    '合计 665 元。现在提交：\n```python\ndelegation_report(\n  delegation_id="D-1",\n  summary="x"\n)\n```\n任务已完成。'
  ])('is no result: %s', (text) => expect(onlyAsksOrAnnounces(text)).toBe(true))

  it.each([
    OFFERED,
    '菜单已完成。\n\n需要我再做一版吗？（注：改价格很快。）',
    '通知：下次盘点是 3 月 5 日，请提前关灶。您觉得这样写可以吗？',
    '三款里没有写卡路里的是龙井奶茶。需要我补上吗？',
    '要不要再加一款？（菜单已保存）',
    'The menu is done. Would you like another version? (It takes a minute.)',
    '（注：全部完成）',
    '通知写好了：周五盘点，请大家提前半小时到店。如有不妥请告诉我，我再修改。',
    '菜单已经放在共享文件夹。\n\n如需别的尺寸，请告诉我，我再做一份。',
    '菜单已完成，放在共享文件夹。要不要再加一款？确认后我马上做。',
    '日期统一写成 3 月 5 日。这样我可以确认三份文件一致。',
    '好的。我需要确认的都问过财务了，单价是 24 元。您看可以吗？',
    '我需要了解三家的报价，已经整理成一张表：A 家 30 元，B 家 28 元。您选哪家？',
    '含税价 318 元，不含税 300 元。我需要确认一点：发票开给哪家？',
    '我需要确认的三项都核对过，已保存到 核对.txt。需要我再查一遍吗？',
    '要写进邮件的话是：请告诉我几点到，我再去接你。共两句。'
  ])('is a result: %s', (text) => expect(onlyAsksOrAnnounces(text)).toBe(false))
})

describe('the last words of a turn', () => {
  type Row = Partial<Pick<AgentJournalRenderItem, 'agentId'>> & { body: object }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields of a row are read.
  const lastOf = (...rows: Row[]) => botTurnLastWords(rows as unknown as AgentJournalRenderItem[])
  const says = (...texts: string[]): Row => ({ body: { kind: 'message', role: 'assistant', blocks: texts.map((text) => ({ type: 'text', text })) } })
  const thinks: Row = { body: { kind: 'message', role: 'reasoning', blocks: [{ type: 'text', text: 'hm' }] } }
  const step = (kind: string): Row => ({ body: { kind } })

  it('are all of a turn without steps', () => {
    expect(lastOf(says('One.', 'Two.'), thinks, says('Three.'))).toBe('One.\nTwo.\nThree.')
  })

  it.each(['tool-call', 'diff', 'approval', 'question'])('begin after the last %s', (kind) => {
    expect(lastOf(says('I begin.'), step(kind), says('Done.'))).toBe('Done.')
    expect(lastOf(says('I begin.'), step(kind), thinks, says(' \n'))).toBeNull()
  })

  it('are the employee\u2019s own, whatever a sub-agent does meanwhile', () => {
    expect(lastOf(says('The result.'), { agentId: 'sub', ...step('tool-call') }, { agentId: 'sub', ...says('I am a helper.') })).toBe('The result.')
  })
})
