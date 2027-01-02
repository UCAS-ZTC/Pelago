// The same on every engine, in the real chats: who handed in before a change is asked there, its closing words are the
// answer, and whoever gave out the parts gets all of them in one message.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { unsettledQueuedMessages } from '../../native-chat/agent-session-wire/delivery/structured-agent-session-queued-stop'
import { readMatterDetails } from '../pelago-matter/matter-details'
import { ENGINES, eventually, openMatterCompany, type MatterCompany } from './pelago-matter-stop.test-fixture'

let company: MatterCompany | undefined
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})

const says = (words: string): string => `[[says ${encodeURIComponent(words)}]]`

describe.skipIf(process.platform === 'win32').each(ENGINES)('a change after parts were handed in, on %s', (_name, agent) => {
  it('is answered in the chats of the parts, and the chief hears of it once', { timeout: 60_000 }, async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const c = await openMatterCompany(agent, { endsAsInApp: true })
    company = c
    const top = await c.handOut(null, 'chief', 'Reading day', c.works('top.txt'))
    await c.working(top.chat)
    const script = await c.handOut('chief', 'nora', 'Script', says('The script for the host is written.'), top.chat)
    const list = await c.handOut('chief', 'ben', 'List', says('The list of chairs is written.'), top.chat)
    await eventually(() => expect([script, list].map((task) => c.status(task.delegationId))).toEqual(['submitted', 'submitted']))
    await c.org.supervisor.actOnDelegation({ callerBot: null, delegationId: script.delegationId, action: 'accept' })

    const answer = 'No number of people stands in it, so it still holds.'
    const passOn = (note: string, agreement: string) =>
      c.org.supervisor.changeOrder({ callerBot: c.bot('chief'), callerSessionId: top.chat, note, agreement })
    await passOn(`60 people instead of 40. ${says(answer)}`, '60 people.')
    await passOn('The whole of it.', 'Reading day for 60 people on 14 March.')
    // The chief's turn goes on, so both calls are still one change that has not gone out.
    const isAsked = async () => (await c.texts(script.chat)).some((text) => text.includes('You handed this part in before the change'))
    await c.org.supervisor.sweepStalledDelegations()
    expect(await isAsked()).toBe(false)
    await c.org.supervisor.sweepStalledDelegations(Date.now() + 60_000)
    const partsOf = () => [script, list].map(({ delegationId }) => c.orgStore.readPartVersion(delegationId))
    await eventually(() =>
      expect(partsOf()).toMatchObject([
        { check: 'answered', answer, isTold: true },
        { check: 'answered', answer, isTold: true }
      ])
    )
    for (const { chat } of [script, list]) {
      const asked = (await c.texts(chat)).filter((text) => text.includes('You handed this part in before the change'))
      expect(asked).toHaveLength(1)
      const page = await c.host.history({ sessionId: chat, direction: 'tail' })
      const row = (page.ok ? page.page.items : []).find(({ body }) => JSON.stringify(body).includes('You handed this part in'))
      // Nobody takes it for words of the owner.
      expect(row?.body).toMatchObject({ kind: 'message', memorySource: DELEGATION_UPDATE_SOURCE })
    }
    expect(c.status(script.delegationId)).toBe('accepted')
    expect(c.status(top.delegationId)).toBe('in_progress')
    const { events } = (await readMatterDetails(c.runtime, { kind: 'task', id: top.delegationId }))!
    expect(events.filter(({ kind }) => kind === 'agreed')).toMatchObject([
      { who: 'Chief', note: 'Reading day for 60 people on 14 March.' }
    ])

    // The chief is still at work, so the one message waits for the end of that turn. It brings the report nobody had read
    // yet along, which no longer waits there by itself.
    await eventually(async () => {
      const { journal } = await c.host.conversation(top.chat)
      const waiting = (await unsettledQueuedMessages(journal)).map(({ body }) => JSON.stringify(body))
      expect(waiting).toHaveLength(1)
      expect(waiting[0]).toContain('[Pelago Change Answers')
      expect(waiting[0]!.split(answer)).toHaveLength(3)
      expect(waiting[0]).toContain('The list of chairs is written.')
      expect(waiting[0]).not.toContain('The script for the host is written.')
    })
  })

  it('a promise to tell the others, and nothing done: the chief hears of it in the same chat', { timeout: 60_000 }, async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const c = await openMatterCompany(agent, { endsAsInApp: true })
    company = c
    const top = await c.handOut(null, 'chief', 'Reading day', says('I hand it out.'))
    await eventually(() => expect(c.status(top.delegationId)).toBe('submitted'))
    const list = await c.handOut('chief', 'ben', 'List', c.works('list.txt'), top.chat)
    await c.working(list.chat)
    const reminders = async () => (await c.texts(top.chat)).filter((text) => text.startsWith('[Pelago Change Reminder'))
    await c.ask(top.chat, `Make it 60 people instead of 40. ${says('I am telling everybody now.')}`)
    await eventually(async () => expect(await reminders()).toHaveLength(1))
    expect((await reminders())[0]).toContain(`${list.delegationId} (Ben: List)`)
    // The turn it opens is Pelago's own, so its end brings no second one; thanks bring none either.
    await c.ask(top.chat, `Thanks. ${says('You are welcome.')}`)
    await eventually(async () => expect((await c.texts(top.chat)).filter((text) => text === 'You are welcome.')).toHaveLength(1))
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    expect(await reminders()).toHaveLength(1)
  })
})
