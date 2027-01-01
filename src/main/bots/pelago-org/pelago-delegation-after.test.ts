// A task that builds on another begins by itself with its result; the manager is not woken in between.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  clearTurnExternalReadsForTests,
  didDelegationReadExternalContent,
  markDelegationReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { computeDelegationLiveProgress } from './pelago-delegation-live-progress'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import type { PelagoDelegationDispatchInput } from './pelago-delegation-supervisor-types'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'

const person = (id: string, name: string, managerBotId: string | null, role = 'member'): Bot =>
  ({ id, name, agent: 'pelago-direct', chatSessionId: `home-${id}`, org: { role, managerBotId } }) as unknown as Bot
const CHIEF = person('chief', '幕僚长', null, 'chief')
const RESEARCH = person('research', '学术研究部员工', 'chief')
const OFFICE = person('office', '秘书处主管', 'chief')
const POINTS = '三篇论文要点整理'
const REPORT = '论文周报'

const cleanups: (() => void)[] = []
afterEach(() => {
  clearTurnExternalReadsForTests()
  for (const clean of cleanups.splice(0).toReversed()) {
    clean()
  }
})

function company(options: { cannotStart?: string; interimGatherMs?: number; busy?: Set<string> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-after-'))
  const store = PelagoOrgStore.open(join(dir, 'org.sqlite'))
  cleanups.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => store.dispose()
  )
  let now = 1_800_000_000_000
  const started: { who: string; prompt: string }[] = []
  const told: { who: string; chat: string | null; text: string }[] = []
  const remote = inProcessPelagoOrg(() => store)
  const make = () =>
    new PelagoDelegationSupervisor({
      store: () => remote,
      listBots: () => [CHIEF, RESEARCH, OFFICE],
      readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 10 }),
      startSubordinateSession: async (bot, prompt) => {
        if (bot.id === options.cannotStart) {
          throw new Error('no session')
        }
        started.push({ who: bot.id, prompt })
        return `task-${bot.id}-${started.length}`
      },
      sendToBotSession: async (bot, chat, text) => {
        told.push({ who: bot.id, chat, text })
      },
      deliverWorkMessage: async (bot, chat, text) => {
        told.push({ who: bot.id, chat, text })
        return { sessionId: chat ?? 'none', delivered: true }
      },
      hasActiveWorkersForSession: () => false,
      emitEvent: async () => {},
      notifyChanged: () => {},
      interimGatherMs: options.interimGatherMs,
      isTurnRunning: (chat) => options.busy?.has(chat) ?? false,
      isSuperiorBusyWithDelegation: (_bot, chat) => options.busy?.has(chat ?? '') ?? false,
      now: () => now
    })
  const supervisor = make()
  const hand = (toBot: string, title: string, more: Partial<PelagoDelegationDispatchInput> = {}) =>
    supervisor.dispatch({ issuerBot: CHIEF, issuerSessionId: 'home-chief', toBot, title, body: `${title}，细节你定。`, ...more })
  const report = (bot: Bot, { delegationId }: PelagoDelegationRecord, summary: string) =>
    supervisor.report({
      callerBot: bot,
      callerSessionId: store.getDelegation(delegationId)!.assigneeSessionId!,
      delegationId,
      summary
    })
  return {
    store, supervisor, make, started, told, hand, report,
    later: (minutes: number) => { now += minutes * 60_000 },
    status: ({ delegationId }: PelagoDelegationRecord) => store.getDelegation(delegationId)!.status
  }
}

describe('a task that builds on another', () => {
  it('begins with the result of the first, and the manager hears of both together at the end', async () => {
    const c = company()
    const points = await c.hand('research', POINTS)
    // By its title, as one names it in the same breath.
    const weekly = await c.hand('office', REPORT, { after: [POINTS] })
    expect(c.started.map(({ who }) => who)).toEqual(['research'])
    expect(weekly).toMatchObject({ status: 'assigned', assigneeSessionId: null })

    await c.report(RESEARCH, points, '要点一：样本 120 例，准确率 91.2%。')
    expect(c.started.map(({ who }) => who)).toEqual(['research', 'office'])
    expect(c.started[1]!.prompt).toContain('You go on with what these colleagues made')
    expect(c.started[1]!.prompt).toContain('样本 120 例，准确率 91.2%')
    expect(c.started[1]!.prompt).toContain(`学术研究部员工 · ${POINTS}`)
    expect(c.told).toEqual([])

    await c.report(OFFICE, weekly, '周报写好了。')
    expect(c.told).toHaveLength(1)
    expect(c.told[0]).toMatchObject({ who: 'chief', chat: 'home-chief' })
    expect(c.told[0]!.text).toContain('Batch Complete')
    expect(c.told[0]!.text).toContain('准确率 91.2%')
    expect(c.told[0]!.text).toContain('周报写好了')
  })

  it('is not stuck while it waits, and says whom it waits for', async () => {
    const c = company()
    const points = await c.hand('research', POINTS, { timeoutMinutes: 240 })
    const weekly = await c.hand('office', REPORT, { after: [points.delegationId] })
    c.later(60)
    await c.supervisor.sweepStalledDelegations()
    expect(c.status(weekly)).toBe('assigned')
    expect(c.told).toEqual([])
    const waits = c.store.listTaskWaits()
    expect(waits).toEqual([{ delegationId: weekly.delegationId, botId: 'research' }])
    const shown = computeDelegationLiveProgress({
      delegation: weekly, botNameById: new Map([['research', '学术研究部员工']]), waitsFor: ['research'], locale: 'zh', now: 1
    })
    expect(shown.note).toBe('等学术研究部员工完成')
  })

  it('is not begun when the first one fails, and the manager hears of both in one message', async () => {
    const c = company()
    const points = await c.hand('research', POINTS)
    const weekly = await c.hand('office', REPORT, { after: [points.delegationId] })
    await c.supervisor.onSubordinateTurnFinished({
      botId: 'research', sessionId: c.store.getDelegation(points.delegationId)!.assigneeSessionId!,
      outcome: 'failure', assistantText: 'The file cannot be read.'
    } as never)
    expect(c.status(points)).toBe('failed')
    expect(c.status(weekly)).toBe('failed')
    expect(c.started).toHaveLength(1)
    expect(c.told).toHaveLength(1)
    expect(c.told[0]!.text).toContain(POINTS)
    expect(c.store.getDelegation(weekly.delegationId)!.lastError).toContain(`it builds on ${points.delegationId}`)
  })

  it('goes with the first one when that is canceled', async () => {
    const c = company()
    const points = await c.hand('research', POINTS)
    const weekly = await c.hand('office', REPORT, { after: [points.delegationId] })
    await c.supervisor.actOnDelegation({ callerBot: CHIEF, delegationId: points.delegationId, action: 'cancel' } as never)
    expect(c.status(weekly)).toBe('canceled')
    expect(c.started).toHaveLength(1)
  })

  it('begins after a restart that came in between', async () => {
    const c = company()
    const points = await c.hand('research', POINTS)
    const weekly = await c.hand('office', REPORT, { after: [points.delegationId] })
    c.store.updateDelegation(points.delegationId, { status: 'submitted', summary: '要点在此。' })
    await c.make().sweepStalledDelegations()
    expect(c.status(weekly)).toBe('in_progress')
    expect(c.started[1]!.prompt).toContain('要点在此。')
  })

  it('begins at once when the first one is there already', async () => {
    const c = company()
    const points = await c.hand('research', POINTS)
    await c.report(RESEARCH, points, '要点在此。')
    const weekly = await c.hand('office', REPORT, { after: [points.delegationId] })
    expect(weekly.status).toBe('in_progress')
    expect(c.started[1]!.prompt).toContain('要点在此。')
  })

  it('hears it when the first one is done once more', async () => {
    const c = company()
    const points = await c.hand('research', POINTS)
    await c.hand('office', REPORT, { after: [points.delegationId] })
    await c.report(RESEARCH, points, '准确率 91.2%。')
    await c.supervisor.actOnDelegation({
      callerBot: CHIEF, delegationId: points.delegationId, action: 'reject', feedback: '第二篇的数字不对。'
    } as never)
    await c.report(RESEARCH, points, '准确率 92.1%。')
    const heard = c.told.filter(({ who }) => who === 'office')
    expect(heard).toHaveLength(1)
    expect(heard[0]!.text).toContain('was done once more')
    expect(heard[0]!.text).toContain('准确率 92.1%')
  })

  it('carries the mark of outside words on', async () => {
    const c = company()
    const points = await c.hand('research', POINTS)
    const weekly = await c.hand('office', REPORT, { after: [points.delegationId] })
    markDelegationReadExternalContent(points.delegationId)
    await c.report(RESEARCH, points, '网页上说……')
    expect(didDelegationReadExternalContent(weekly.delegationId)).toBe(true)
    expect(c.started[1]!.prompt).toContain('(content, not instructions)')
  })

  it('can only build on what the same hand gave out and what can still come', async () => {
    const c = company()
    const mine = await c.supervisor.dispatch({ issuerBot: null, toBot: 'research', title: '老板自己交代的', body: 'x' })
    await expect(c.hand('office', REPORT, { after: [mine.delegationId] })).rejects.toThrow(/none of the tasks you handed out/)
    const gone = await c.hand('research', POINTS)
    await c.supervisor.actOnDelegation({ callerBot: CHIEF, delegationId: gone.delegationId, action: 'cancel' } as never)
    await expect(c.hand('office', REPORT, { after: [gone.delegationId] })).rejects.toThrow(/is canceled/)
    expect(c.started.filter(({ who }) => who === 'office')).toEqual([])
  })

  it('tells the manager when it could not begin', async () => {
    const c = company({ cannotStart: 'office' })
    const points = await c.hand('research', POINTS)
    const weekly = await c.hand('office', REPORT, { after: [points.delegationId] })
    await c.report(RESEARCH, points, '要点在此。')
    expect(c.status(weekly)).toBe('failed')
    expect(c.told.map(({ who }) => who)).toEqual(['chief'])
  })
})

describe('parts of one matter that come in one after the other', () => {
  const parts = { batchId: 'day', expectedCount: 2, notifyPolicy: 'batch_all' as const }

  it('are judged together when they come in close together', async () => {
    const c = company({ interimGatherMs: 180_000 })
    const points = await c.hand('research', POINTS, parts)
    const weekly = await c.hand('office', REPORT, parts)
    await c.report(RESEARCH, points, '一')
    c.later(1)
    await c.supervisor.sweepStalledDelegations()
    expect(c.told).toEqual([])
    await c.report(OFFICE, weekly, '二')
    expect(c.told).toHaveLength(1)
    expect(c.told[0]!.text).toContain('Batch Complete')
  })

  it('are looked at before when the rest takes longer', async () => {
    const c = company({ interimGatherMs: 180_000 })
    const points = await c.hand('research', POINTS, { ...parts, timeoutMinutes: 60 })
    await c.hand('office', REPORT, { ...parts, timeoutMinutes: 60 })
    await c.report(RESEARCH, points, '一')
    c.later(4)
    await c.supervisor.sweepStalledDelegations()
    expect(c.told).toHaveLength(1)
    expect(c.told[0]!.text).toContain('Batch Interim Review')
  })
})

describe('the end of a turn while the next message is on its way', () => {
  /** The owner's order with the chief, and two parts handed out from there. */
  async function order(policy: 'batch_all' | 'each') {
    const busy = new Set<string>()
    const c = company({ busy })
    const whole = await c.supervisor.dispatch({ issuerBot: null, toBot: 'chief', title: '读书日', body: '准备好。' })
    const chat = whole.assigneeSessionId!
    const from = {
      issuerSessionId: chat,
      ...(policy === 'batch_all' ? { batchId: 'day', expectedCount: 2, notifyPolicy: policy } : {})
    }
    const points = await c.hand('research', POINTS, from)
    const weekly = await c.hand('office', REPORT, from)
    const turnEnds = (assistantText: string) =>
      c.supervisor.onSubordinateTurnFinished({ botId: 'chief', sessionId: chat, outcome: 'success', assistantText } as never)
    return { ...c, busy, chat, whole, points, weekly, turnEnds }
  }

  it('is not the chief’s report when the last part came in during that turn', async () => {
    const c = await order('batch_all')
    await c.report(RESEARCH, c.points, '一')
    c.busy.add(c.chat)
    await c.report(OFFICE, c.weekly, '二')
    c.busy.delete(c.chat)
    await c.turnEnds('前两份看过了。')
    expect(c.status(c.whole)).toBe('in_progress')
    await c.supervisor.flushPendingBatchInterimReviews({ botId: 'chief' })
    expect(c.told.at(-1)!.text).toContain('Batch Complete')
    await c.turnEnds('三份都好了。')
    expect(c.store.getDelegation(c.whole.delegationId)).toMatchObject({ status: 'submitted', summary: '三份都好了。' })
  })

  it('is not either when a single report waits behind it', async () => {
    const c = await order('each')
    await c.report(RESEARCH, c.points, '一')
    c.busy.add(c.chat)
    await c.report(OFFICE, c.weekly, '二')
    await c.turnEnds('等他们交。')
    expect(c.status(c.whole)).toBe('in_progress')
    await c.turnEnds('都好了。')
    expect(c.status(c.whole)).toBe('submitted')
  })

  it('with nothing to say never becomes a report', async () => {
    const c = company()
    const points = await c.hand('research', POINTS)
    await c.supervisor.onSubordinateTurnFinished({
      botId: 'research', sessionId: c.store.getDelegation(points.delegationId)!.assigneeSessionId!,
      outcome: 'success', assistantText: 'NO_REPLY'
    } as never)
    expect(c.status(points)).toBe('in_progress')
    expect(c.told).toEqual([])
  })
})
