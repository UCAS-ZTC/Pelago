import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoDelegationStatus } from '../../shared/ztc-bots/pelago-delegation-contract'
import {
  eventually,
  openFinishedJobCompany,
  type FinishedJobCompany
} from './bot-finished-job-chats.test-fixture'
import { setHostControlledBrowserBridge } from '../pelago-direct/pelago-direct-browser-port'
import { finishedJobChats } from './bot-finished-job-chats'
import {
  clearExecutionApprovalWaitersForTests,
  registerExecutionApprovalWaiter
} from './pelago-org/pelago-exec-approval-registry'

const SECOND = 1_000
const REST = 91 * SECOND

let company: FinishedJobCompany | undefined
beforeEach(() => {
  // The runtime's own stores ask a worker thread that only the built app has.
  const warn = console.warn
  vi.spyOn(console, 'warn').mockImplementation((...args) => {
    if (!String(args[0]).startsWith('[bots]') || String(args[0]).includes('finished')) {
      warn(...args)
    }
  })
})
afterEach(async () => {
  setHostControlledBrowserBridge(null)
  clearExecutionApprovalWaitersForTests()
  await company?.dispose()
  company = undefined
})

const open = async (options?: Parameters<typeof openFinishedJobCompany>[0]) =>
  (company = await openFinishedJobCompany(options))

async function handedIn(c: FinishedJobCompany, botIndex = 2, title = 'Write the notice') {
  const task = await c.dispatch(c.bots[botIndex]!, title)
  const sessionId = task.assigneeSessionId!
  await c.settled(sessionId, 1)
  await eventually(() =>
    expect(c.orgStore.getDelegation(task.delegationId)?.status).toBe('submitted')
  )
  return { ...task, sessionId }
}

async function rest(c: FinishedJobCompany, ms = REST): Promise<void> {
  c.pass(ms)
  await c.sweep()
}

/** A request of Dex's colleague, sent to one of Dex's chats. */
function askDex(c: FinishedJobCompany, sessionId: string, id = 'msg-ask'): string {
  const request = {
    rootKey: id,
    fromBotId: 'agy',
    toBotId: 'dex',
    purpose: 'question' as const,
    depth: 1,
    record: '{}',
    messageId: id
  }
  c.mail.reserveBotRequest(request)
  c.mail.db
    .prepare("UPDATE bot_requests SET created_at = datetime(?, 'unixepoch') WHERE message_id = ?")
    .run(Math.floor(c.now() / SECOND), id)
  c.mail.admitReservedBotRequest({
    id,
    from: `orca_session_id:${c.bots[1]!.chatSessionId}`,
    to: `orca_session_id:${sessionId}`,
    subject: 'Which date?',
    body: 'Which date is it?'
  })
  return id
}

// The stand-ins are found with `ps`; Windows has its own test in windows-left-children.test.ts.
describe.skipIf(process.platform === 'win32')('a chat whose job is over', () => {
  it.each([
    ['Antigravity', 1],
    ['Codex', 2]
  ] as const)(
    'on %s ends its engine and command servers, and goes on where it was',
    async (_name, index) => {
      const c = await open()
      const { sessionId, delegationId } = await handedIn(c, index)
      expect(await c.processes()).toBeGreaterThanOrEqual(3)
      await c.sweep()
      expect(c.running(sessionId)).toBe(true)

      await rest(c)
      expect(c.running(sessionId)).toBe(false)
      await eventually(async () => expect(await c.processes()).toBe(0))

      await c.supervisor.actOnDelegation({
        callerBot: c.bots[0]!,
        delegationId,
        action: 'reject',
        feedback: 'Please add the date.'
      })
      await c.settled(sessionId, 2)
      const notes = c.engineNotes()
      const [first, again] = notes.filter((note) => ['new', 'resume'].includes(note.event))
      expect(again).toMatchObject({ event: 'resume', id: first!.id, cwd: first!.cwd })
      const starts = notes.filter((note) => note.event === 'start')
      expect(starts.map((note) => note.role)).toEqual([c.bots[index]!.id, c.bots[index]!.id])
      expect(notes.filter((note) => note.text?.includes('Please add the date.'))).toHaveLength(1)
      const texts = await c.texts(sessionId)
      for (const text of ['answer 1', 'answer 2']) {
        expect(texts.filter((entry) => entry === text)).toHaveLength(1)
      }
    }
  )

  it('is found by the host’s own clock', async () => {
    const c = await open({ looksEveryMs: 50 })
    const { sessionId } = await handedIn(c)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(c.running(sessionId)).toBe(true)
    c.pass(REST)
    await eventually(() => expect(c.running(sessionId)).toBe(false))
  })

  it('takes a message that comes while it ends once, whichever is first', async () => {
    const c = await open()
    const { sessionId } = await handedIn(c)
    for (let round = 0; round < 6; round += 1) {
      c.pass(REST)
      // From before the end to well into it.
      const ending = c.sweep()
      await new Promise((resolve) => setTimeout(resolve, round * 15))
      const sent = await c.say(c.bots[2]!, sessionId, `question ${round}`)
      expect(sent.outcome.kind).toBe('sent')
      await ending
      await c.settled(sessionId, round + 2)
      const asked = c.engineNotes().filter((note) => note.text === `question ${round}`)
      expect(asked).toHaveLength(1)
    }
    const texts = await c.texts(sessionId)
    expect(texts.filter((text) => text.startsWith('answer '))).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => `answer ${n}`)
    )
  })

  it('goes on while it is watched, and ends once nobody watches', async () => {
    const c = await open()
    const { sessionId } = await handedIn(c)
    const close = await c.host.subscribe({ id: 'window', sessionId, emit: () => {} })
    await rest(c)
    expect(c.running(sessionId)).toBe(true)
    close()
    await c.sweep()
    expect(c.running(sessionId)).toBe(false)
  })

  it('leaves main chats and chats the owner opened to the owner’s setting, and Never to all', async () => {
    const c = await open()
    const dex = c.bots[2]!
    const own = await c.openChat(dex)
    const home = await c.openChat(dex, dex.chatSessionId!)
    // A colleague's question in a chat that was there before is no reason to end that chat.
    c.pass(10 * SECOND)
    c.mail.recordBotRequestOutcome(askDex(c, own), 'answered')
    c.mail.recordBotRequestOutcome(askDex(c, home, 'msg-home'), 'answered')
    for (const id of [own, home]) {
      await c.say(dex, id, 'Hello')
      await c.settled(id, 1)
    }
    c.settings.nativeChatIdleStopMinutes = 0
    const { sessionId } = await handedIn(c)
    await rest(c, 24 * 60 * 60 * SECOND)
    expect([own, home, sessionId].map(c.running)).toEqual([true, true, true])

    c.settings.nativeChatIdleStopMinutes = 240
    await c.say(dex, own, 'Hello again')
    await c.settled(own, 2)
    await c.say(dex, home, 'Hello again')
    await c.settled(home, 2)
    await rest(c)
    expect([own, home, sessionId].map(c.running)).toEqual([true, true, false])
    await rest(c, 240 * 60 * SECOND)
    expect([own, home].map(c.running)).toEqual([false, false])
  })

  it('a run cancelled while it works still ends, though its one release came too early', async () => {
    const c = await open()
    const dex = c.bots[2]!
    const sessionId = await c.openChat(dex)
    await c.say(dex, sessionId, 'Daily check')
    const run = { id: 'run-1', automationId: 'auto-1', chatSessionId: sessionId, status: 'dispatched' }
    c.automations.push({ id: 'auto-1', name: 'Check', workspaceId: `folder:${dex.folderWorkspaceId}`, bot: { runsIn: 'new' } })
    c.automationRuns.set('auto-1', [run])
    await c.settled(sessionId, 1)
    await rest(c)
    expect(c.running(sessionId)).toBe(true)
    run.status = 'dispatch_failed'
    await c.sweep()
    expect(c.running(sessionId)).toBe(false)
  })

  it('a chat opened for a colleague’s request ends once the request is answered', async () => {
    const c = await open()
    const dex = c.bots[2]!
    const sessionId = '0b0a3cf5-1111-4c50-9d3c-6a8f4b1f7a10'
    const request = askDex(c, sessionId)
    c.pass(SECOND)
    await c.openChat(dex, sessionId)
    await c.say(dex, sessionId, 'Which date is it?')
    await c.settled(sessionId, 1)
    await rest(c)
    expect(c.running(sessionId)).toBe(true)
    c.mail.recordBotAnswer(request)
    await c.sweep()
    expect(c.running(sessionId)).toBe(false)
  })

  it('stays while anything is open', async () => {
    const c = await open()
    const dex = c.bots[2]!
    const { sessionId, delegationId } = await handedIn(c)
    const isFinished = async () => (await finishedJobChats(c.runtime, [sessionId])).has(sessionId)
    expect(await isFinished()).toBe(true)

    for (const status of ['in_progress', 'assigned', 'stalled', 'escalated'] as PelagoDelegationStatus[]) {
      c.orgStore.updateDelegation(delegationId, { status, settledAt: null }, c.now())
      expect(await isFinished(), status).toBe(false)
    }
    for (const status of ['accepted', 'canceled', 'failed', 'submitted'] as PelagoDelegationStatus[]) {
      c.orgStore.updateDelegation(delegationId, { status, settledAt: c.now() }, c.now())
      expect(await isFinished(), status).toBe(true)
    }

    const child = c.orgStore.createDelegation(
      { issuerBotId: dex.id, issuerSessionId: sessionId, assigneeBotId: 'agy', title: 'Part', body: 'Part' },
      c.now()
    )
    expect(await isFinished(), 'a task it handed out').toBe(false)
    c.orgStore.updateDelegation(child.delegationId, { status: 'submitted', settledAt: c.now() }, c.now())
    expect(await isFinished()).toBe(true)

    const proposal = c.orgStore.createProposal({
      actorBotId: dex.id,
      actorBotName: dex.name,
      action: 'work',
      targetId: 'w-1',
      summary: 'May I?',
      payloadJson: JSON.stringify({ sessionId })
    } as never)
    expect(await isFinished(), 'a request for a yes').toBe(false)
    c.orgStore.decideProposal(proposal.proposalId, 'approved')
    expect(await isFinished()).toBe(true)

    registerExecutionApprovalWaiter({
      proposalId: 'P-1', sessionId, botId: dex.id, action: 'shell.exec', fingerprint: 'f'
    } as never)
    expect(await isFinished(), 'a command that waits for a yes').toBe(false)
    clearExecutionApprovalWaitersForTests()
    expect(await isFinished()).toBe(true)

    c.mail.admitBotRequest({
      rootKey: 'r', fromBotId: dex.id, toBotId: 'agy', purpose: 'question', depth: 1, record: '{}',
      message: { from: `orca_session_id:${sessionId}`, to: 'bot:agy', subject: 'Price?', body: 'Price?' }
    })
    expect(await isFinished(), 'a question to a colleague').toBe(false)
    c.mail.db.exec('DELETE FROM bot_requests')
    expect(await isFinished()).toBe(true)

    let isPageOpen = true
    setHostControlledBrowserBridge({
      peekTarget: () => ({ hasOpenPage: isPageOpen })
    } as never)
    expect(await isFinished(), 'a page it has open').toBe(false)
    isPageOpen = false
    expect(await isFinished()).toBe(true)
  })

  it('leaves a chat as it is when what it waits for can’t be read', async () => {
    const c = await open()
    const { sessionId } = await handedIn(c)
    Object.defineProperty(c.runtime, 'botItems', { value: { openedStore: () => ({ needsYouChatIds: () => Promise.reject(new Error('locked')) }) } })
    await rest(c)
    expect(c.running(sessionId)).toBe(true)
  })

  it.each([
    ['before', false],
    ['now', true]
  ] as const)('twelve short tasks at once: the processes over time, %s', { timeout: 120_000 }, async (name, endsFinished) => {
    const c = await open({ endsFinished })
    const tasks = await Promise.all(
      Array.from({ length: 12 }, (_, n) => handedIn(c, 1 + (n % 2), `Task ${n}`))
    )
    const counted = [`0:${await c.processes()}`]
    for (const [minute, step] of [[1, 1], [2, 1], [5, 3], [30, 25], [36, 6]] as const) {
      await rest(c, step * 60 * SECOND)
      counted.push(`${minute}:${await c.processes()}`)
    }
    console.log(`[engines] ${name}, minute:processes ${counted.join(' ')}`)
    const began = performance.now()
    await c.say(c.botOf(tasks[0]!.sessionId), tasks[0]!.sessionId, 'One more thing')
    await c.settled(tasks[0]!.sessionId, 2)
    console.log(`[engines] ${name}, an answer after starting again took ${Math.round(performance.now() - began)} ms`)
    expect(Number(counted[0]!.split(':')[1])).toBeGreaterThanOrEqual(36)
    expect(counted[2]).toBe(endsFinished ? '2:0' : counted[0]!.replace('0:', '2:'))
    expect(counted.at(-1)).toBe('36:0')
  })
})
