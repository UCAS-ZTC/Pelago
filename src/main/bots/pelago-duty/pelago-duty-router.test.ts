import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import { failureTriageRule } from '../../../shared/ztc-events/pelago-failure-triage'
import { isSuperiorDelegationPrompt } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { DUTY_RULE_ID } from '../../../shared/ztc-events/pelago-duty-message'
import { ZtcCardsStore } from '../ztc-cards/ztc-cards-store'
import { inProcessZtcCards } from '../ztc-cards/ztc-cards-ops'
import { ZtcEventEngine, type ZtcEventEmitInput } from '../ztc-events/ztc-event-engine'
import { inProcessZtcEvents } from '../ztc-events/ztc-events-ops'
import { ZtcEventsStore } from '../ztc-events/ztc-events-store'
import { waitingEvents } from './pelago-duty-host'
import { PelagoDutyRouter } from './pelago-duty-router'

const person = (
  id: string,
  role: 'chief' | 'lead' | 'member',
  managerBotId: string | null,
  paused = false
): Bot => ({ id, name: id, paused, org: { role, managerBotId } }) as unknown as Bot

/** The owner's company at Grok Bot: research hands its weekly report to the secretariat, execution looks after both. */
const company = (): Bot[] => [
  person('chief', 'chief', null),
  person('execution', 'lead', 'chief'),
  person('research', 'member', 'execution'),
  person('servers', 'member', 'execution')
]

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const clean of cleanups.splice(0).toReversed()) {
    clean()
  }
})

function setUp(bots: Bot[] = company()) {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-duty-'))
  const events = ZtcEventsStore.open(join(dir, 'events.sqlite'))
  const cards = ZtcCardsStore.open(join(dir, 'cards.sqlite'))
  const store = inProcessZtcEvents(() => events)
  const sent: { to: string; text: string; openedBy: string; fromOutside: boolean }[] = []
  const byRule: string[] = []
  const state = { stopped: false, refuses: false, readOutside: '' }
  const makeDuty = () => new PelagoDutyRouter({
    org: () => ({ bots }),
    isStopped: async () => state.stopped,
    readOutside: (sessionId) => sessionId === state.readOutside,
    send: async ({ bot, text, messageId, fromOutside }) => {
      const openedBy = `orca:${messageId}`
      if (!state.refuses) {
        sent.push({ to: bot.id, text, openedBy, fromOutside })
      }
      return { sessionId: `chat-${bot.id}`, delivered: !state.refuses, openedBy }
    },
    record: async (dispatch) => {
      await store.appendDispatch(dispatch)
    },
    unfinished: () => waitingEvents(store),
    locale: () => 'en',
    cli: 'pelago',
    gatherMs: 0
  })
  const duty = makeDuty()
  const engine = new ZtcEventEngine({
    duty,
    store: () => store,
    botCards: {
      upsert: (input) => inProcessZtcCards(() => cards).upsert(input),
      patchPoint: (input) => inProcessZtcCards(() => cards).patchPoint(input)
    },
    wakeBot: async ({ botId }) => {
      byRule.push(botId)
      return `woke ${botId}`
    },
    runAutomation: async (id) => id,
    runCommand: async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
    notifyChanged: () => {}
  })
  cleanups.push(
    () => rmSync(dir, { recursive: true, force: true }),
    () => events.dispose(),
    () => cards.dispose(),
    () => duty.dispose()
  )
  return { engine, sent, byRule, state, bots, duty, makeDuty }
}

const missed = (automationId: string, actorBotId: string): ZtcEventEmitInput => ({
  type: 'automation.missed',
  source: `automation:${automationId}`,
  subject: automationId,
  actorBotId,
  payload: { automationId, automationName: `Task ${automationId}`, missed: 'off', dueAt: 1 },
  result: { ok: false }
})
const failed = (automationId: string, actorBotId: string, error = 'disk full'): ZtcEventEmitInput => ({
  type: 'automation.failed',
  source: `automation:${automationId}`,
  subject: automationId,
  actorBotId,
  payload: { automationId, automationName: `Task ${automationId}`, doneBy: actorBotId },
  result: { ok: false, error }
})
const turn = (kind: 'completed' | 'failed', actorBotId: string, openedBy?: string): ZtcEventEmitInput => ({
  type: `bot.turn.${kind}`,
  source: `bot:${actorBotId}`,
  subject: `chat-${actorBotId}`,
  actorBotId,
  payload: { botId: actorBotId, ...(openedBy ? { workTurn: true, openedBy } : {}) },
  result: kind === 'failed' ? { ok: false, error: 'HTTP 502' } : { ok: true }
})
/** Everything already on its way has been sent. */
const settled = async (): Promise<void> => {
  for (let round = 0; round < 20; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('an event finds whoever is responsible, without a rule', () => {
  it('tells an employee about all their tasks that did not run in one message, and the history says so', async () => {
    const { engine, sent } = setUp()
    const { event } = await engine.emit(missed('weekly', 'research'))
    await engine.emit(missed('daily', 'research'))
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]!.to).toBe('research')
    expect(sent[0]!.text).toContain('Task weekly')
    expect(sent[0]!.text).toContain('Task daily')
    expect(sent[0]!.text).toContain('`pelago automations run weekly`')
    await settled()
    const { dispatches } = await engine.getTrace(event.correlationId)
    expect(dispatches).toMatchObject([{ ruleId: DUTY_RULE_ID, status: 'ok', actionKind: 'wake_bot' }])
  })

  it('tells the manager when a task failed, and not again for the same cause', async () => {
    const { engine, sent } = setUp()
    await engine.emit(failed('backup', 'servers'))
    await settled()
    await engine.emit(failed('backup', 'servers'))
    await settled()
    expect(sent.map(({ to }) => to)).toEqual(['execution'])
    await engine.emit(failed('backup', 'servers', 'no such host'))
    await settled()
    expect(sent.map(({ to }) => to)).toEqual(['execution', 'execution'])
  })

  it('goes past a paused employee and a paused manager', async () => {
    const bots = company().map((bot) => (bot.id === 'research' || bot.id === 'execution' ? { ...bot, paused: true } : bot))
    const { engine, sent } = setUp(bots)
    await engine.emit(missed('weekly', 'research'))
    await settled()
    expect(sent.map(({ to }) => to)).toEqual(['chief'])
  })

  it('moves up when the one told breaks off, waits at the top, and goes out again once things work', async () => {
    const { engine, sent } = setUp()
    await engine.emit(missed('weekly', 'research'))
    await settled()
    await engine.emit(turn('failed', 'research', sent[0]!.openedBy))
    await settled()
    await engine.emit(turn('failed', 'execution', sent[1]!.openedBy))
    await settled()
    await engine.emit(turn('failed', 'chief', sent[2]!.openedBy))
    await settled()
    expect(sent.map(({ to }) => to)).toEqual(['research', 'execution', 'chief'])
    expect(sent[2]!.text).toContain('Task weekly')
    expect(sent[2]!.text).toContain('Could not deal with it: execution')
    await engine.emit(turn('completed', 'servers'))
    await settled()
    expect(sent.map(({ to }) => to)).toEqual(['research', 'execution', 'chief', 'chief'])
    await engine.emit(turn('completed', 'chief', sent[3]!.openedBy))
    await engine.emit(turn('completed', 'servers'))
    await settled()
    expect(sent).toHaveLength(4)
  })

  it('keeps a matter whose chat took no message and sends it when things work again', async () => {
    const { engine, sent, state } = setUp()
    state.refuses = true
    const { event } = await engine.emit(failed('backup', 'servers'))
    await settled()
    expect(sent).toEqual([])
    expect((await engine.getTrace(event.correlationId)).dispatches).toMatchObject([
      { status: 'failed' },
      { status: 'skipped', summary: 'duty_waits' }
    ])
    state.refuses = false
    await engine.emit(turn('completed', 'research'))
    await settled()
    expect(sent.map(({ to }) => to)).toEqual(['execution'])
  })

  it('waits for the same model service, not for anybody at all', async () => {
    const own = { providerId: 'a', modelId: 'm' }
    const bots = company().map((bot) => ({ ...bot, modelFabric: bot.id === 'servers' ? own : { ...own, providerId: 'b' } }) as Bot)
    const { engine, sent } = setUp(bots)
    await engine.emit(failed('weekly', 'execution'))
    await settled()
    await engine.emit(turn('failed', 'chief', sent[0]!.openedBy))
    await settled()
    await engine.emit(turn('completed', 'servers'))
    await settled()
    expect(sent).toHaveLength(1)
    await engine.emit(turn('completed', 'research'))
    await settled()
    expect(sent.map(({ to }) => to)).toEqual(['chief', 'chief'])
  })

  it('takes up after a restart what nobody could deal with, and only that', async () => {
    const { engine, sent, duty, makeDuty } = setUp()
    await engine.emit(failed('settled', 'execution'))
    await settled()
    await engine.emit(turn('completed', 'chief', sent[0]!.openedBy))
    await engine.emit(failed('open', 'execution', 'model gone'))
    await settled()
    await engine.emit(turn('failed', 'chief', sent[1]!.openedBy))
    await settled()
    duty.dispose()
    const next = makeDuty()
    await next.resume()
    await settled()
    expect(sent).toHaveLength(3)
    expect(sent[2]!.text).toContain('Task open')
    expect(sent[2]!.text).not.toContain('Task settled')
    const again = makeDuty()
    await again.resume()
    await settled()
    expect(sent).toHaveLength(3)
    next.dispose()
    again.dispose()
  })

  it('asks the chief once about an outside event nobody looks after, and leaves one with a rule to the rule', async () => {
    const { engine, sent, byRule } = setUp()
    const paper = { type: 'paper.published', source: 'local.webhook', payload: { title: 'A paper' } }
    await engine.emit(paper)
    await engine.emit(paper)
    await settled()
    expect(sent).toMatchObject([{ to: 'chief', fromOutside: true }])
    await engine.upsertRule({
      id: 'r', name: 'r', enabled: true, eventTypes: ['order.paid'], cooldownMs: 0,
      routes: [{ id: 'a', name: 'a', action: { kind: 'wake_bot', botId: 'servers', promptTemplate: 'x' } }]
    })
    await engine.emit({ type: 'order.paid', source: 'local.webhook' })
    await settled()
    expect(byRule).toEqual(['servers'])
    expect(sent).toHaveLength(1)
  })
})

describe('who may turn to the owner', () => {
  const needsOwner = (actorBotId: string): ZtcEventEmitInput => ({
    type: 'automation.completed',
    source: 'automation:weekly',
    subject: 'weekly',
    actorBotId,
    payload: { automationId: 'weekly', automationName: 'Weekly', outcome: 'needs_owner', outcomeNeeds: 'a password' }
  })

  it('gives a task that asks for the owner to the manager, unless its employee may ask the owner', async () => {
    const bots = company().map((bot) =>
      bot.id === 'servers' ? ({ ...bot, org: { ...bot.org, authority: { contactOwner: true } } } as Bot) : bot
    )
    const { engine, sent } = setUp(bots)
    await engine.emit(needsOwner('research'))
    await settled()
    expect(sent.map(({ to }) => to)).toEqual(['execution'])
    expect(sent[0]!.text).toContain('What they need: a password')
    await engine.emit(needsOwner('servers'))
    await engine.emit(needsOwner('chief'))
    await engine.emit({ ...needsOwner('research'), payload: { automationId: 'weekly', outcome: 'done' } })
    await settled()
    expect(sent).toHaveLength(1)
  })

  it('tells the owner of the end of a call only where the one called may turn to them', async () => {
    const { engine, sent } = setUp()
    await engine.emit(failed('backup', 'servers'))
    await engine.emit(failed('plan', 'execution'))
    await vi.waitFor(() => expect(sent).toHaveLength(2))
    const quiet = Object.fromEntries(sent.map(({ to, text }) => [to, isSuperiorDelegationPrompt(text)]))
    expect(quiet).toEqual({ execution: true, chief: false })
  })
})

describe('what must not happen', () => {
  it('never loses the mark of outside words on the way up', async () => {
    const { engine, sent, state } = setUp()
    state.readOutside = 'run-chat'
    const event = failed('papers', 'research')
    await engine.emit({ ...event, payload: { ...event.payload, chatSessionId: 'run-chat' } })
    await settled()
    await engine.emit(turn('failed', 'execution', sent[0]!.openedBy))
    await settled()
    await engine.emit(failed('backup', 'servers'))
    await settled()
    expect(sent.map(({ to, fromOutside }) => [to, fromOutside])).toEqual([
      ['execution', true],
      ['chief', true],
      ['execution', false]
    ])
  })

  it('lets a rule of the owner go first, and the manager go before the ready-made rule', async () => {
    const { engine, sent, byRule } = setUp()
    await engine.upsertRule({
      ...failureTriageRule('servers', { name: 'n', description: 'd', routeName: 'r', prompt: 'p' }),
      enabled: true
    })
    await engine.emit(failed('weekly', 'research'))
    await settled()
    expect(byRule).toEqual([])
    expect(sent.map(({ to }) => to)).toEqual(['execution'])
    await engine.upsertRule({
      id: 'mine', name: 'mine', enabled: true, eventTypes: ['automation.failed'], cooldownMs: 0,
      routes: [{ id: 'a', name: 'a', action: { kind: 'wake_bot', botId: 'chief', promptTemplate: 'x' } }]
    })
    await engine.emit(failed('backup', 'servers'))
    await settled()
    expect(byRule).toEqual(['chief'])
    expect(sent).toHaveLength(1)
  })

  it('leaves a company without managers to the ready-made rule', async () => {
    const { engine, sent, byRule } = setUp([person('a', 'member', null), person('b', 'member', null)])
    await engine.upsertRule({
      ...failureTriageRule('b', { name: 'n', description: 'd', routeName: 'r', prompt: 'p' }),
      enabled: true
    })
    await engine.emit(failed('weekly', 'a'))
    await settled()
    expect(byRule).toEqual(['b'])
    expect(sent).toEqual([])
  })

  it('calls nobody while all automatic work is stopped, nor for what looks after itself', async () => {
    const { engine, sent, state } = setUp()
    await engine.emit({ ...failed('a', 'servers'), payload: { automationId: 'a', outcome: 'needs_owner' } })
    // The owner was talking to them, so the owner saw it.
    await engine.emit(turn('failed', 'servers'))
    const handled = turn('failed', 'servers', 'orca:x')
    await engine.emit({ ...handled, payload: { ...handled.payload, delegationHandled: true } })
    await engine.emit({ type: 'delegation.failed', source: 'delegation:1', actorBotId: 'servers' })
    await engine.emit(turn('completed', 'servers'))
    state.stopped = true
    await engine.emit(missed('weekly', 'research'))
    await settled()
    expect(sent).toEqual([])
  })
})
