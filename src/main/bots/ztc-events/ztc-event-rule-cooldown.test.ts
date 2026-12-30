// The wait of an event rule: what a new rule gets, what an edit keeps, and what becomes of the event that came too soon.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZtcEventEngine } from './ztc-event-engine'
import { inProcessZtcEvents } from './ztc-events-ops'
import { ZtcEventsStore, type ZtcEventRuleUpsertInput } from './ztc-events-store'

const RULE: ZtcEventRuleUpsertInput = {
  id: 'backup',
  name: 'Backup done',
  eventTypes: ['backup.done'],
  routes: [
    { id: 'r1', name: 'Wake', action: { kind: 'wake_bot', botId: 'ada', promptTemplate: 'Look.' } }
  ]
}

let store: ZtcEventsStore
let engine: ZtcEventEngine
let woken: string[]

beforeEach(() => {
  store = ZtcEventsStore.open(':memory:')
  woken = []
  engine = new ZtcEventEngine({
    store: () => inProcessZtcEvents(() => store),
    botCards: { upsert: async () => ({}) as never, patchPoint: async () => ({}) as never },
    wakeBot: async ({ event }) => {
      woken.push(String(event.payload.name))
      return 'woke ada'
    },
    runAutomation: async () => 'ran',
    runCommand: async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
    notifyChanged: () => {}
  })
})

afterEach(() => {
  engine.dispose()
  store.dispose()
})

const backup = (name: string, occurredAt: number, subject?: string) =>
  engine.emit({
    type: 'backup.done',
    source: 'local.webhook',
    payload: { name },
    occurredAt,
    ...(subject ? { subject } : {})
  })

describe('the wait an event rule is saved with', () => {
  it('is 30 seconds for a new rule that names none, with or without an id', async () => {
    expect((await engine.upsertRule(RULE)).cooldownMs).toBe(30_000)
    expect((await engine.upsertRule({ ...RULE, id: undefined })).cooldownMs).toBe(30_000)
  })

  it('is what the rule says, 0 included', async () => {
    expect((await engine.upsertRule({ ...RULE, cooldownMs: 0 })).cooldownMs).toBe(0)
    expect((await engine.upsertRule({ ...RULE, id: 'b', cooldownMs: 5_000 })).cooldownMs).toBe(5_000)
  })

  it('stays as it is when an edit does not mention it', async () => {
    await engine.upsertRule({ ...RULE, cooldownMs: 0 })
    expect((await engine.upsertRule({ ...RULE, name: 'Renamed' })).cooldownMs).toBe(0)
    expect((await engine.toggleRule('backup', false))?.cooldownMs).toBe(0)
    await engine.upsertRule({ ...RULE, cooldownMs: 90_000 })
    expect((await engine.upsertRule({ ...RULE, name: 'Again' })).cooldownMs).toBe(90_000)
  })
})

describe('an event inside the wait', () => {
  const start = 1_800_000_000_000

  it('wakes the employee once for the same subject, and again after the wait', async () => {
    await engine.upsertRule(RULE)
    await backup('A', start, 'disk-a')
    await backup('A again', start + 10_000, 'disk-a')
    await backup('A later', start + 30_000, 'disk-a')
    expect(woken).toEqual(['A', 'A later'])
  })

  it('does not hold back another subject', async () => {
    await engine.upsertRule(RULE)
    await backup('A', start, 'disk-a')
    await backup('B', start + 1_000, 'disk-b')
    expect(woken).toEqual(['A', 'B'])
  })

  it('is kept with a plain reason when neither event names a subject', async () => {
    await engine.upsertRule(RULE)
    await backup('A', start)
    const second = await backup('B', start + 1_000)
    expect(woken).toEqual(['A'])
    const trace = await engine.getTrace(second.event.correlationId)
    expect(trace.events[0]?.payload).toEqual({ name: 'B' })
    expect(trace.dispatches).toHaveLength(1)
    expect(trace.dispatches[0]).toMatchObject({ status: 'skipped', ruleName: 'Backup done' })
    expect(trace.dispatches[0]?.summary).toBe(
      'cooldown_active (30000ms): this rule already ran for this kind of event less than 30 s ago, so it did nothing this time. The event names no subject; events with different subjects do not hold each other back.'
    )
  })

  it('runs at once when someone runs the recorded event again', async () => {
    await engine.upsertRule(RULE)
    await backup('A', Date.now())
    const second = await backup('B', Date.now())
    const replayed = await engine.replay(second.event.eventId)
    expect(replayed.dispatches[0]?.status).toBe('ok')
    expect(woken).toEqual(['A', 'B'])
  })
})
