// What holds now on a matter, and the parts that were handed in before it changed. Everything runs on a real store; only
// the chats are played.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { isSuperiorDelegationPrompt } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import type { PelagoDelegationRecord, PelagoDelegationStatus } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { DELEGATION_UPDATE_SOURCE, pelagoWorkNotice, pelagoWorkNoticeText } from '../../../shared/ztc-bots/pelago-work-notice'
import { executeDirectDelegationQuestionTool } from '../../pelago-direct/pelago-direct-collab-question-ops'
import SyncDatabase from '../../sqlite/sync-database'
import { agreementsAbout } from './pelago-agreement-list'
import type { ChatTurnState } from './pelago-delegation-chat-turn'
import { botNames, orderContextOf } from './pelago-delegation-order'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { onlyLookedUp } from './pelago-order-people'
import { callReaches, type OwnerTurn } from './pelago-owner-turn-record'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const person = (id: string, name: string, managerBotId: string | null, role = 'member'): Bot =>
  ({ id, name, agent: 'pelago-direct', chatSessionId: `home-${id}`, org: { role, managerBotId } }) as unknown as Bot
const CHIEF = person('chief', '幕僚长', null, 'chief')
const PLAN = person('plan', '规划处主管', 'chief', 'lead')
const EXEC = person('exec', '执行处主管', 'chief', 'lead')
const SERVERS = person('servers', '系统控制部员工', 'exec')
const PRESS = person('press', '宣传处员工', 'chief')
const COMPANY = [CHIEF, PLAN, EXEC, SERVERS, PRESS]
const FIRST = '60 人，分 6 组，3 月 14 日 9 点开始，地点图书馆一楼。'
const SECOND = '50 人，分 5 组，3 月 14 日 9 点开始，地点图书馆一楼。'

type Sent = { to: string | null; text: string; id?: string; source?: string; delivery?: string }
const cleanups: (() => void)[] = []
afterEach(() => cleanups.splice(0).toReversed().forEach((clean) => clean()))

function company(options: { bots?: Bot[]; ownerSays?: string; running?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-agreement-'))
  const path = join(dir, 'org.sqlite')
  let store = PelagoOrgStore.open(path)
  cleanups.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => store.dispose()
  )
  const clock = { now: 1_800_000_000_000 }
  const sent: Sent[] = []
  const withdrawn: string[] = []
  const started: string[] = []
  const turns = new Map<string, ChatTurnState>()
  const ownerTurns = new Map<string, OwnerTurn>()
  const remote = inProcessPelagoOrg(() => store)
  const makeSupervisor = (): PelagoDelegationSupervisor =>
    new PelagoDelegationSupervisor({
      store: () => remote,
      listBots: () => options.bots ?? COMPANY,
      readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
      startSubordinateSession: async (bot, prompt) => {
        started.push(prompt)
        return `task-${bot.id}-${started.length}`
      },
      sendToBotSession: async (_bot, to, text, routing) => {
        sent.push({ to, text, id: routing?.messageId })
      },
      deliverWorkMessage: async (_bot, to, text, routing) => {
        sent.push({ to, text, id: routing?.messageId, source: routing?.source, delivery: routing?.delivery })
        return { sessionId: to ?? 'none', delivered: true }
      },
      withdrawQueuedDelegationWakes: async (_bot, sessionId, key) => {
        withdrawn.push(`${sessionId} ${key}`)
        return 0
      },
      ownerWordsOfTurn: async (sessionId) => (options.ownerSays ? { id: `${sessionId}:m1`, words: options.ownerSays } : null),
      readChatTurn: async (sessionId) => turns.get(sessionId) ?? null,
      isTurnRunning: (sessionId) => options.running?.includes(sessionId) ?? false,
      readOwnerTurn: async (sessionId) => ownerTurns.get(sessionId) ?? null,
      hasActiveWorkersForSession: () => false,
      emitEvent: async () => {},
      notifyChanged: () => {},
      now: () => clock.now
    } satisfies PelagoSupervisorDeps)
  const c = {
    path,
    clock,
    sent,
    withdrawn,
    started,
    turns,
    ownerTurns,
    remote,
    supervisor: makeSupervisor(),
    store: () => store,
    /** The app is closed and opened again. */
    restart: () => {
      store.dispose()
      store = PelagoOrgStore.open(path)
      c.supervisor = makeSupervisor()
    },
    hand: (
      from: Bot | null,
      to: Bot,
      title: string,
      parent: PelagoDelegationRecord | null = null,
      status: PelagoDelegationStatus = 'in_progress',
      more: { batchId?: string; summary?: string; fromChat?: string } = {}
    ): PelagoDelegationRecord => {
      const made = store.createDelegation(
        {
          batchId: more.batchId ?? null,
          parentDelegationId: parent?.delegationId ?? null,
          issuerBotId: from?.id ?? null,
          issuerSessionId: more.fromChat ?? parent?.assigneeSessionId ?? null,
          assigneeBotId: to.id,
          assigneeSessionId: `task-${to.id}-${title}`,
          title,
          body: `${title}，按 40 人准备。`,
          acceptanceCriteria: null,
          notifyPolicy: more.batchId ? 'batch_all' : 'each',
          grantScopes: [],
          depth: (parent?.depth ?? 0) + 1,
          maxRevisions: 3,
          timeoutMs: 600_000
        } as Parameters<PelagoOrgStore['createDelegation']>[0],
        clock.now - 60_000
      )
      const isIn = status === 'submitted' || status === 'accepted'
      return store.updateDelegation(
        made.delegationId,
        { status, ...(isIn ? { summary: more.summary ?? `${title} 40 人版`, settledAt: clock.now - 40_000 } : {}) },
        clock.now - 50_000
      )!
    },
    change: (from: Bot, chat: string, note: string, agreement?: string, delegationId?: string) => {
      clock.now += 1_000
      return c.supervisor.changeOrder({ callerBot: from, callerSessionId: chat, note, agreement, delegationId })
    },
    /** The asked turn ends with these words. */
    says: (bot: Bot, chat: string, assistantText: string, outcome = 'success') => {
      clock.now += 1_000
      return c.supervisor.onSubordinateTurnFinished({ botId: bot.id, sessionId: chat, outcome, assistantText })
    },
    report: (bot: Bot, task: PelagoDelegationRecord, summary: string) => {
      clock.now += 1_000
      return c.supervisor.report({
        callerBot: bot,
        callerSessionId: task.assigneeSessionId!,
        delegationId: task.delegationId,
        summary
      })
    },
    take: (): Sent[] => sent.splice(0),
    status: (task: PelagoDelegationRecord) => store.getDelegation(task.delegationId)?.status
  }
  return c
}

/** The owner's order to the chief: one part accepted, one handed in, one under way. */
function readingDay(c: ReturnType<typeof company>) {
  const owner = c.hand(null, CHIEF, '读书日活动')
  const plan = c.hand(CHIEF, PLAN, '主持人串词', owner, 'accepted')
  const list = c.hand(CHIEF, EXEC, '借用清单', owner, 'submitted')
  const poster = c.hand(CHIEF, PRESS, '海报', owner)
  return { owner, plan, list, poster, chief: owner.assigneeSessionId! }
}

const to = (sent: readonly Sent[]): (string | null)[] => sent.map((one) => one.to).toSorted()

describe('the current agreement of a matter', () => {
  it('reaches those at work, and asks whoever handed in, accepted or not, whether it touches their part', async () => {
    const c = company()
    const { plan, list, poster, chief } = readingDay(c)
    const told = await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)

    const sent = c.take()
    expect(to(sent)).toEqual([list, plan, poster].map(({ assigneeSessionId }) => assigneeSessionId).toSorted())
    for (const { text, source, id } of sent) {
      expect(text).toContain(FIRST)
      expect(text).toContain('· Version 1 ·')
      expect(source ?? DELEGATION_UPDATE_SOURCE).toBe(DELEGATION_UPDATE_SOURCE)
      expect(id).toMatch(/^\d{13}-[0-9a-f]{32}$/)
    }
    const asked = sent.find((one) => one.to === plan.assigneeSessionId)!
    expect(asked.text).toContain('You handed this part in before the change')
    expect(asked.delivery).toBe('queue')
    expect(sent.find((one) => one.to === poster.assigneeSessionId)!.text).not.toContain('You handed this part in')
    expect(told.told).toEqual(['宣传处员工'])
    expect(told.asked.toSorted()).toEqual(['执行处主管', '规划处主管'].toSorted())
    expect(told.message).toContain('(version 1)')
    expect(told.message).toContain('Let the result go out after that')
  })

  it('brings whoever gave out the parts all answers in one message, after the last one', async () => {
    const c = company()
    const { plan, list, chief } = readingDay(c)
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    c.take()
    await c.says(PLAN, plan.assigneeSessionId!, '串词里没有人数，所以仍然适用。')
    expect(c.take()).toEqual([])
    await c.report(EXEC, list, '借用清单 60 人版：椅子 64 把。')

    const sent = c.take()
    expect(to(sent)).toEqual([chief])
    expect(sent[0]!.text).toContain('串词里没有人数，所以仍然适用。')
    expect(sent[0]!.text).toContain('椅子 64 把')
    expect(sent[0]!.text).not.toContain('主持人串词 40 人版')
    expect(c.status(plan)).toBe('accepted')
    expect(c.status(list)).toBe('submitted')
    // Asked once: the end of the turn that reported, the sweep and another turn there start nothing more.
    await c.says(EXEC, list.assigneeSessionId!, '已重新交回。')
    await c.supervisor.sweepStalledDelegations()
    expect(c.take()).toEqual([])
    const shown = pelagoWorkNotice({ blocks: [{ type: 'text', text: sent[0]!.text }], memorySource: DELEGATION_UPDATE_SOURCE })
    expect(shown?.mark.kind).toBe('result')
    expect(shown?.senders.map(({ name }) => name).toSorted()).toEqual(['执行处主管', '规划处主管'].toSorted())
  })

  it('opens an accepted part again for the correction, and only for that', async () => {
    const c = company()
    const { owner, plan, list, chief } = readingDay(c)
    await expect(c.report(PLAN, plan, '改了。')).rejects.toThrow(/cannot accept a new report/)
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    await c.report(PLAN, plan, '串词 60 人版。')
    const again = c.store().getDelegation(plan.delegationId)!
    expect(again).toMatchObject({ status: 'submitted', summary: '串词 60 人版。' })
    expect(again.revisionHistory?.at(-1)).toMatchObject({ status: 'accepted', summary: '主持人串词 40 人版', answersChange: true })
    await c.says(EXEC, list.assigneeSessionId!, '清单不按人数，仍然适用。')
    expect(c.take().at(-1)!.text).toContain('串词 60 人版。')
    await c.supervisor.actOnDelegation({ callerBot: CHIEF, delegationId: plan.delegationId, action: 'accept', reportVersion: 2 })
    await expect(c.report(PLAN, plan, '再改。')).rejects.toThrow(/cannot accept a new report/)
    // Over is over: nobody hands in for a matter the owner has accepted.
    await c.change(CHIEF, chief, '50 人。', SECOND)
    c.store().updateDelegation(owner.delegationId, { status: 'accepted' }, c.clock.now)
    await expect(c.report(PLAN, plan, '50 人版。')).rejects.toThrow(/cannot accept a new report/)
  })

  it('takes the place of the changes before it for whoever joins later; what is passed on after it stands behind it', async () => {
    const c = company()
    const { owner, poster, chief } = readingDay(c)
    await c.change(PRESS, poster.assigneeSessionId!, '海报要 A3。')
    await c.change(CHIEF, chief, '60 人，不是 40 人。', `${FIRST}海报 A3。`)
    await c.change(CHIEF, chief, '只有 50 人了。', `${SECOND}海报 A3。`)
    await c.change(PRESS, poster.assigneeSessionId!, '打印店周一关门。')
    const late = c.hand(CHIEF, SERVERS, '签到', owner)
    const order = { context: await orderContextOf(c.remote, late), nameOf: botNames(COMPANY) }
    const text = buildPelagoDirectivePrompt(late, CHIEF, { useNativeCollabTools: true, order })
    expect(text).toContain('按 40 人准备')
    expect(text).toContain(SECOND)
    expect(text).not.toContain(FIRST)
    expect(text).not.toContain('海报要 A3。')
    expect(text).not.toContain('What changed since then')
    expect(text.indexOf('打印店周一关门。')).toBeGreaterThan(text.indexOf(SECOND))
    // Kept all the same.
    expect(c.store().listOrderNotes([owner.delegationId])).toHaveLength(4)
    expect(await agreementsAbout(() => c.remote, [late, poster])).toMatchObject({
      agreements: [{ version: 2, text: `${SECOND}海报 A3。` }]
    })
  })

  it('costs a job without changes nothing', async () => {
    const c = company()
    const { owner, list } = readingDay(c)
    await c.report(EXEC, list, '借用清单，改了错别字，共 12 项。')
    expect(c.store().readAgreement([owner.delegationId])).toBeNull()
    expect(c.store().readPartVersion(list.delegationId)).toBeNull()
    expect((await orderContextOf(c.remote, list)).agreement).toBeNull()
    // The ordinary wake, as before.
    expect(c.take().map(({ text }) => text.split(' \u00b7 ')[0])).toEqual(['[Pelago Corrected Report'])
  })

  it('is written by whoever is responsible; a change from anybody else is told as before and asks nobody', async () => {
    const c = company()
    const { owner, plan, poster } = readingDay(c)
    const own = poster.assigneeSessionId!
    await expect(c.change(PRESS, own, '馆里 16:30 关门。', FIRST)).rejects.toThrow(/幕僚长 is responsible/)
    expect(c.take()).toEqual([])
    await c.change(PRESS, own, '馆里 16:30 关门。')
    const sent = c.take()
    expect(to(sent)).toEqual([owner.assigneeSessionId])
    // The chief judges whether it becomes the agreement.
    expect(sent[0]!.text).toContain(`${plan.delegationId} (规划处主管: 主持人串词)`)
    expect(c.store().readAgreement([owner.delegationId])).toBeNull()
  })

  it('moves on also when a change is passed on without writing down what holds now', async () => {
    const c = company()
    const { owner, plan, list, chief } = readingDay(c)
    await c.change(CHIEF, chief, '60 人，不是 40 人。')
    const sent = c.take()
    expect(sent.find((one) => one.to === plan.assigneeSessionId)!.text).toContain('60 人，不是 40 人。')
    expect(sent.find((one) => one.to === list.assigneeSessionId)!.text).not.toContain('What holds now')
    expect(c.store().readAgreement([owner.delegationId])).toMatchObject({ version: 1, text: null })
  })

  it('a note that nobody called a change wakes nobody who has handed in', async () => {
    const c = company()
    const { poster, chief, plan } = readingDay(c)
    await c.supervisor.changeOrder({ callerBot: CHIEF, callerSessionId: chief, note: '海报先不急。', isOnlyNote: true })
    expect(to(c.take())).toEqual([poster.assigneeSessionId])
    expect(c.store().readPartVersion(plan.delegationId)).toBeNull()
  })

  it('is kept whole, and the same text said again wakes nobody', async () => {
    const c = company({ ownerSays: '60 人，不是 40 人。' })
    const { owner, chief } = readingDay(c)
    const long = `${FIRST}${'每组一张桌子。'.repeat(1_500)}`
    await c.change(CHIEF, chief, '人数变了。', long)
    c.take()
    await c.change(CHIEF, chief, '人数变了。', long)
    expect(c.take()).toEqual([])
    expect(c.store().readAgreement([owner.delegationId])).toMatchObject({ version: 1, text: long })
  })
})

describe('who is asked about a change, and when', () => {
  it('leaves out what was stopped and what was only looked up, and says so', async () => {
    const c = company()
    const { owner, chief } = readingDay(c)
    const gone = c.hand(CHIEF, SERVERS, '旧海报', owner, 'canceled')
    const hours = c.store().createDelegation(
      { ...owner, parentDelegationId: owner.delegationId, issuerBotId: 'chief', assigneeBotId: 'servers', assigneeSessionId: 'task-hours', title: '查图书馆开放时间', body: '查开放时间。' } as never,
      c.clock.now
    )
    c.store().updateDelegation(hours.delegationId, { status: 'submitted', summary: '每天 9 点到 17 点。' }, c.clock.now)
    const told = await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    expect(to(c.take())).not.toContain('task-hours')
    expect(told.message).toContain(`only looked something up: ${hours.delegationId}`)
    expect(told.message).not.toContain(gone.delegationId)
    // Anything less clear is asked: here the change may well touch what was looked up.
    const asOf = (more: Partial<PelagoDelegationRecord>) => onlyLookedUp({ ...hours, summary: '可以。', ...more }, '60 人，不是 40 人。')
    expect(asOf({})).toBe(true)
    expect(asOf({ title: '查哪里能坐 40 人' })).toBe(false)
    expect(asOf({ title: '写开放时间说明' })).toBe(false)
    expect(asOf({ resultJson: JSON.stringify({ deliverablePaths: ['C:/x/a.xlsx'] }) })).toBe(false)
  })

  it('asks a part that builds on others after those, in one message with what they put right', async () => {
    const c = company()
    const { owner, plan, list, chief } = readingDay(c)
    const chairs = c.hand(EXEC, SERVERS, '清点椅子', list, 'accepted')
    const notice = c.hand(CHIEF, PRESS, '通知', owner, 'submitted')
    c.store().saveTaskAfter(notice.delegationId, [list.delegationId], 'b', c.clock.now)
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    expect(to(c.take())).not.toContain(list.assigneeSessionId)

    await c.report(SERVERS, chairs, '椅子 64 把。')
    const forList = c.take()
    // The lead hears of it together with the change, not in a message of its own.
    expect(to(forList)).toEqual([list.assigneeSessionId])
    expect(forList[0]!.text).toContain('椅子 64 把。')
    expect(forList[0]!.text).toContain(FIRST)
    await c.report(EXEC, list, '借用清单 60 人版。')
    const forNotice = c.take()
    expect(to(forNotice)).toEqual([notice.assigneeSessionId])
    expect(forNotice[0]!.text).toContain('借用清单 60 人版。')
    await c.says(PRESS, notice.assigneeSessionId!, '通知里没有人数，仍然适用。')
    expect(c.take()).toEqual([])
    await c.says(PLAN, plan.assigneeSessionId!, '串词没有人数，仍然适用。')
    expect(to(c.take())).toEqual([chief])
  })

  it('counts only the newest of several changes', async () => {
    const c = company()
    const { plan, list, chief } = readingDay(c)
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    // Its turn about the first change is running when the second one comes.
    c.turns.set(plan.assigneeSessionId!, { turnId: 't1', startedAt: c.clock.now + 10, told: [c.sent.find((one) => one.to === plan.assigneeSessionId)!.text], added: [], isBusy: true })
    c.take()
    c.clock.now += 5_000
    await c.change(CHIEF, chief, '只有 50 人了。', SECOND)
    expect(c.withdrawn).toContain(`${list.assigneeSessionId} change:${list.delegationId}`)
    expect(to(c.take())).toContain(plan.assigneeSessionId)

    await c.says(PLAN, plan.assigneeSessionId!, '60 人也适用。')
    await c.says(EXEC, list.assigneeSessionId!, '清单仍然适用。')
    expect(c.take()).toEqual([])
    c.turns.set(plan.assigneeSessionId!, { turnId: 't2', startedAt: c.clock.now, told: [], added: [], isBusy: false })
    await c.says(PLAN, plan.assigneeSessionId!, '50 人也适用。')
    const sent = c.take()
    expect(to(sent)).toEqual([chief])
    expect(sent[0]!.text).toContain('50 人也适用。')
    expect(sent[0]!.text).not.toContain('60 人也适用。')
  })

  it('loses nobody when the app is closed in between, and asks nobody twice', async () => {
    const c = company()
    const { owner, plan, list, chief } = readingDay(c)
    // Saved, and closed before anybody was told.
    c.store().saveNewVersion({
      rootIds: [owner.delegationId],
      change: { noteId: 'n1', kind: 'change', fromBotId: 'chief', text: '60 人，不是 40 人。', ownerWords: null, outside: false, createdAt: c.clock.now },
      text: FIRST,
      atWorkIds: [owner.delegationId],
      askedIds: [plan.delegationId, list.delegationId]
    })
    c.restart()
    expect(c.store().applyStartupGrace(c.clock.now)).toBe(true)
    await c.supervisor.sweepStalledDelegations()
    expect(to(c.take())).toEqual([list, plan].map(({ assigneeSessionId }) => assigneeSessionId).toSorted())
    await c.says(PLAN, plan.assigneeSessionId!, '仍然适用。')
    c.restart()
    await c.supervisor.sweepStalledDelegations()
    expect(c.take()).toEqual([])
    await c.says(EXEC, list.assigneeSessionId!, '也仍然适用。')
    expect(to(c.take())).toEqual([chief])
  })

  it('does not wait for ever: who gives no answer is named as not confirmed', async () => {
    const c = company()
    const { plan, list, chief } = readingDay(c)
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    await c.says(PLAN, plan.assigneeSessionId!, '', 'failure')
    c.take()
    c.clock.now += 700_000
    await c.supervisor.sweepStalledDelegations()
    const answers = c.take().filter(({ text }) => text.startsWith('[Pelago Change Answers'))
    expect(to(answers)).toEqual([chief])
    expect(answers[0]!.text).toContain(`**${list.delegationId}** (执行处主管 \u00b7 not-confirmed)`)
    expect(answers[0]!.text).toContain(`**${plan.delegationId}** (规划处主管 \u00b7 not-confirmed)`)
  })

  it('brings the answers with the closing message of a batch that is still to come', async () => {
    const c = company()
    const chat = CHIEF.chatSessionId!
    const plan = c.hand(CHIEF, PLAN, '串词', null, 'submitted', { batchId: 'day', fromChat: chat })
    const list = c.hand(CHIEF, EXEC, '清单', null, 'in_progress', { batchId: 'day', fromChat: chat })
    await c.change(CHIEF, chat, '60 人，不是 40 人。', FIRST, list.delegationId)
    c.take()
    await c.report(EXEC, list, '清单 60 人版。')
    // All parts are in, and one of them is still being looked at.
    expect(c.take()).toEqual([])
    await c.says(PLAN, plan.assigneeSessionId!, '没有人数，仍然适用。')
    const sent = c.take()
    expect(to(sent)).toEqual([chat])
    expect(sent[0]!.text).toContain('[Pelago Batch Complete')
    expect(sent[0]!.text).toContain('没有人数，仍然适用。')
  })

  it('holds a waiting task until what it builds on was looked at again', async () => {
    const c = company()
    const chat = CHIEF.chatSessionId!
    const plan = await c.supervisor.dispatch({ issuerBot: CHIEF, issuerSessionId: chat, toBot: 'plan', title: '方案', body: '40 人。' })
    const list = await c.supervisor.dispatch({ issuerBot: CHIEF, issuerSessionId: chat, toBot: 'exec', title: '清单', body: '40 人。', batchId: 'day' })
    await c.supervisor.dispatch({ issuerBot: CHIEF, issuerSessionId: chat, toBot: 'press', title: '通知', body: '写通知。', after: [plan.delegationId, list.delegationId], batchId: 'day' })
    await c.report(PLAN, plan, '方案 40 人版。')
    await c.change(CHIEF, chat, '60 人，不是 40 人。', FIRST, list.delegationId)
    await c.report(EXEC, list, '清单 60 人版。')
    expect(c.started).toHaveLength(2)
    await c.report(PLAN, plan, '方案 60 人版。')
    expect(c.started).toHaveLength(3)
    expect(c.started[2]).toContain('方案 60 人版。')
    expect(c.started[2]).toContain(FIRST)
  })
})

describe('before a result goes out', () => {
  it('the one who hands it to the owner hears once which parts nobody confirmed', async () => {
    const c = company()
    const { owner, plan, list, poster, chief } = readingDay(c)
    c.store().updateDelegation(poster.delegationId, { status: 'canceled' }, c.clock.now)
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    // The end of this turn is no report: the answers open the next one.
    await c.says(CHIEF, chief, '已告诉大家，等他们回话。')
    expect(c.status(owner)).toBe('in_progress')
    await c.says(PLAN, plan.assigneeSessionId!, '没有人数，仍然适用。')
    const early = c.report(CHIEF, owner, '都好了。')
    await expect(early).rejects.toThrow(new RegExp(`${list.delegationId}.*asked, no answer yet`))
    await expect(early).rejects.not.toThrow(new RegExp(plan.delegationId))
    await c.report(CHIEF, owner, '都好了，借用清单尚未确认。')
    expect(c.status(owner)).toBe('submitted')
  })

  it('a report by a turn that has not read the change gets it at that moment', async () => {
    const c = company()
    const { poster, chief } = readingDay(c)
    const chat = poster.assigneeSessionId!
    c.turns.set(chat, { turnId: 't1', startedAt: c.clock.now - 30_000, told: [], added: [], isBusy: true })
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    c.take()
    await expect(c.report(PRESS, poster, '海报 40 人版。')).rejects.toThrow(FIRST)
    expect(c.withdrawn).toContain(`${chat} change:${poster.delegationId}`)
    await c.report(PRESS, poster, '海报 60 人版。')
    expect(c.store().readPartVersion(poster.delegationId)).toMatchObject({ madeFrom: 1, check: null })
  })
})

describe('several calls about one matter in one turn', () => {
  const chat = CHIEF.chatSessionId!
  const three = (c: ReturnType<typeof company>) =>
    [PLAN, EXEC, PRESS].map((who) => c.hand(CHIEF, who, `${who.name}的部分`, null, 'in_progress', { batchId: 'day', fromChat: chat }))

  it('are one change: each hears it once, when the turn ends, as it stands then', async () => {
    const c = company({ running: [chat] })
    const parts = three(c)
    c.store().updateDelegation(parts[2]!.delegationId, { status: 'submitted', summary: '通知 40 人版', settledAt: c.clock.now }, c.clock.now)
    const first = await c.change(CHIEF, chat, '执行处：人数改为 60 人。', '60 人，预算 1000 元。清单要改。', parts[1]!.delegationId)
    const second = await c.change(CHIEF, chat, '规划处：分 6 组。', '60 人，分 6 组。', parts[0]!.delegationId)
    await c.change(CHIEF, chat, '统一口径。', FIRST, parts[1]!.delegationId)
    await c.supervisor.sweepStalledDelegations()
    expect(c.take()).toEqual([])
    expect(first.message).toContain('It goes out as one message when this turn ends, to everybody at work on this order')
    expect(first.told.toSorted()).toEqual(['执行处主管', '规划处主管'].toSorted())
    expect(first.message).toContain('this one call is enough')
    expect(second.message).toContain('(version 1)')

    await c.says(CHIEF, chat, '已通知三个部门。')
    const sent = c.take()
    expect(to(sent)).toEqual(parts.map(({ assigneeSessionId }) => assigneeSessionId).toSorted())
    for (const { text } of sent) {
      expect(text).toContain('· Version 1 ·')
      expect(text).toContain(FIRST)
      // Every word of the three calls, and only the newest text.
      expect(text).toContain('执行处：人数改为 60 人。')
      expect(text).toContain('规划处：分 6 组。')
      expect(text).not.toContain('清单要改。')
    }
    expect(c.store().listAgreements([parts[0]!.delegationId])).toHaveLength(1)
  })

  it('a turn that goes on with other things keeps nobody waiting', async () => {
    const c = company({ running: [chat] })
    const parts = three(c)
    await c.change(CHIEF, chat, '60 人。', FIRST, parts[0]!.delegationId)
    c.clock.now += 60_000
    await c.supervisor.sweepStalledDelegations()
    expect(c.take()).toHaveLength(3)
    await c.change(CHIEF, chat, '50 人。', SECOND, parts[0]!.delegationId)
    await c.says(CHIEF, chat, '好了。')
    expect(c.take().every(({ text }) => text.includes('· Version 2 ·') && text.includes(SECOND))).toBe(true)
  })

  it('whoever read the first words already, when handing in, gets what came after them as the next version', async () => {
    const c = company({ running: [chat] })
    const parts = three(c)
    const own = parts[2]!.assigneeSessionId!
    await c.change(CHIEF, chat, '60 人。', FIRST, parts[0]!.delegationId)
    c.turns.set(own, { turnId: 't1', startedAt: c.clock.now - 30_000, told: [], added: [], isBusy: true })
    await expect(c.report(PRESS, parts[2]!, '通知 40 人版。')).rejects.toThrow(FIRST)
    await c.change(CHIEF, chat, '不，50 人。', SECOND, parts[0]!.delegationId)
    await c.says(CHIEF, chat, '好了。')
    expect(c.take().find((one) => one.to === own)!.text).toContain(SECOND)
    expect(c.store().readAgreement([parts[0]!.delegationId])).toMatchObject({ version: 2, text: SECOND })
  })

  it('the app closed before the turn ended: whoever handed in is asked, and who is at work gets it before handing in', async () => {
    const c = company({ running: [chat] })
    const parts = three(c)
    c.store().updateDelegation(parts[2]!.delegationId, { status: 'submitted', summary: '通知 40 人版', settledAt: c.clock.now }, c.clock.now)
    await c.change(CHIEF, chat, '60 人。', FIRST, parts[0]!.delegationId)
    c.restart()
    await c.supervisor.sweepStalledDelegations()
    expect(to(c.take())).toEqual([parts[2]!.assigneeSessionId])
    c.turns.set(parts[0]!.assigneeSessionId!, { turnId: 't1', startedAt: c.clock.now - 30_000, told: [], added: [], isBusy: true })
    await expect(c.report(PLAN, parts[0]!, '流程 40 人版。')).rejects.toThrow(FIRST)
  })
})

describe('what the owner says while the work is out', () => {
  const chat = CHIEF.chatSessionId!
  const WORDS = '对了，人数改成 60 人，分 6 组，其他不变。'
  const ended = async (c: ReturnType<typeof company>, answer: string, turn: Partial<OwnerTurn> = {}) => {
    c.ownerTurns.set(chat, { messageId: 'm1', words: WORDS, isPassedOn: false, hasWorked: false, ...turn })
    await c.supervisor.remindOfOwnerWords({ botId: 'chief', sessionId: chat, outcome: 'success', assistantText: answer })
    return c.take()
  }
  const out = () => {
    const c = company()
    c.hand(CHIEF, PLAN, '流程表', null, 'in_progress', { fromChat: chat })
    c.hand(CHIEF, EXEC, '物品清单', null, 'submitted', { fromChat: chat })
    return c
  }

  it('a promise to tell the departments that nothing was done about comes back at once, and only once', async () => {
    const c = out()
    // The very words of a chief who called nothing.
    const sent = await ended(c, '收到人数调整为 60 人、分 6 组的指令。我同步通知各部门更新：')
    expect(to(sent)).toEqual([chat])
    expect(sent[0]!.text).toContain(WORDS)
    expect(sent[0]!.text).toMatch(/规划处主管: 流程表.*执行处主管: 物品清单/)
    expect(sent[0]!.text).toContain('leave it')
    expect(await ended(c, '我同步通知各部门更新：')).toEqual([])
    const blocks = [{ type: 'text' as const, text: sent[0]!.text }]
    const shown = pelagoWorkNotice({ blocks, memorySource: DELEGATION_UPDATE_SOURCE })!
    expect([shown.mark.kind, pelagoWorkNoticeText(blocks, shown.mark)]).toEqual(['unsent', WORDS])
    expect(isSuperiorDelegationPrompt(sent[0]!.text)).toBe(true)
  })

  it('is no matter for a reminder once something was passed on, or when nothing is out', async () => {
    expect(await ended(out(), '已通知各部门。', { messageId: 'm2', isPassedOn: true })).toEqual([])
    expect(await ended(company(), '我同步通知各部门更新。', { messageId: 'm3' })).toEqual([])
    const c = out()
    c.clock.now += 1_000
    for (const { delegationId } of c.store().listDelegations({})) {
      c.store().updateDelegation(delegationId, { status: 'accepted' }, c.clock.now)
    }
    expect(await ended(c, '我同步通知各部门更新。', { messageId: 'm4' })).toEqual([])
  })

  it.each([
    ['谢谢，辛苦了。', '不客气。', {}],
    ['进展怎么样？', '流程表还在做，清单已交回。', {}],
    ['帮我把桌面壁纸换成蓝色的。', '换好了。', { hasWorked: true }],
    ['顺便说一句，昨天的咖啡真好喝。', '那就好。', {}],
    ['请自己写三段流程表的介绍，不用交给别人。', '写好了。', { hasWorked: true }],
    ['人数改成 60 人。', '是两场各 60 人，还是一共 60 人？', {}]
  ])('leaves alone what plainly is about something else, or is asked back first: %s', async (words, answer, turn) => {
    expect(await ended(out(), answer, { messageId: words, words, ...turn })).toEqual([])
  })

  it.each([
    ['流程表用蓝色标题。', '好的，用蓝色。'],
    ['改到周六吧。', '好的，周六。'],
    // A chief of an earlier trial, who told nobody either.
    [WORDS, '我会把底稿和主持串词同步改成 60 人、6 组，核对分享时间和物资预算。'],
    ['Make it 60 people instead of 40.', 'Done.'],
    ['谢谢。', '不客气，我已经告诉规划处主管了。']
  ])('asks about what may touch it: %s', async (words, answer) => {
    expect(await ended(out(), answer, { messageId: `${words}!`, words })).toHaveLength(1)
  })

  it.each([
    [{ name: 'delegation_progress', input: { note: 'x' }, state: 'completed' }, true],
    [{ name: 'mcp__pelago__delegation_dispatch', input: {}, state: 'completed' }, true],
    [{ name: 'call_mcp_tool', input: { ServerName: 'pelago', ToolName: 'teammate_send' }, state: 'completed' }, true],
    [{ name: 'shell', input: { command: 'pelago bot delegation progress D-1 --note "60" --tells-everyone' }, state: 'completed' }, true],
    [{ name: 'delegation_action', input: { action: 'reject' }, state: 'completed' }, true],
    [{ name: 'delegation_action', input: { action: 'accept' }, state: 'completed' }, false],
    [{ name: 'delegation_progress', input: { note: 'x' }, state: 'failed' }, false],
    [{ name: 'delegation_list', input: {}, state: 'completed' }, false]
  ])('counts a call that reached colleagues, on every engine: %j', (call, reaches) => {
    expect(callReaches(call)).toBe(reaches)
  })
})

describe('the tool', () => {
  it('passes what holds now on as a change for everybody, and refuses a book instead of cutting it', async () => {
    const taken: unknown[] = []
    const call = (args: Record<string, unknown>) =>
      executeDirectDelegationQuestionTool('delegation_progress', args, {} as never, {
        recordDelegationProgress: async (_caller: unknown, input: unknown) => {
          taken.push(input)
          return {}
        }
      } as never)
    await call({ note: '60 人，不是 40 人。', agreement: FIRST })
    expect(taken).toEqual([{ note: '60 人，不是 40 人。', tellsEveryone: true, agreement: FIRST }])
    await expect(call({ note: '改。', agreement: 'x'.repeat(20_001) })).rejects.toThrow(/exceeds maximum length/)
  })
})

describe('a store an older version opens', () => {
  it('has the structure of 0.2.24, and shows it nothing but words', async () => {
    const c = company()
    const { owner, chief } = readingDay(c)
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    c.store().dispose()
    const db = new SyncDatabase(c.path)
    try {
      expect(db.pragma('user_version', { simple: true })).toBe(14)
      // What 0.2.24 asks for: everything that stands with the first task, each unknown kind as one more change.
      const rows = db.prepare('SELECT kind, note FROM pelago_order_notes WHERE root_id IN (?) ORDER BY rowid').all(owner.delegationId)
      expect(rows).toEqual([
        { kind: 'change', note: '60 人，不是 40 人。' },
        { kind: 'agreement', note: FIRST }
      ])
      expect(db.prepare("SELECT COUNT(*) AS n FROM pelago_order_notes WHERE kind = 'part' AND root_id NOT LIKE 'part:%'").get()).toEqual({ n: 0 })
    } finally {
      db.close()
    }
    c.restart()
  })
})

describe('a person who opens the message', () => {
  it('reads what changed and what holds now, without the instructions', async () => {
    const c = company()
    const { plan, chief } = readingDay(c)
    await c.change(CHIEF, chief, '60 人，不是 40 人。', FIRST)
    const { text } = c.take().find((one) => one.to === plan.assigneeSessionId)!
    const blocks = [{ type: 'text' as const, text }]
    const shown = pelagoWorkNotice({ blocks, memorySource: DELEGATION_UPDATE_SOURCE })!
    expect(shown.senders.map(({ name }) => name)).toEqual(['幕僚长'])
    expect(pelagoWorkNoticeText(blocks, shown.mark)).toBe(`**主持人串词**\n\n60 人，不是 40 人。\n\n${FIRST}`)
  })
})
