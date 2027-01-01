// Stopping a matter on every engine, looked at from what must not happen afterwards: the file that is not written, the
// process that is gone, the message nobody gets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { matterStopMarkOf } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { StandInAgent } from '../bot-finished-job-chats.test-fixture'
import { freePort } from '../../employee-actions/employee-local-page.test-fixture'
import { ENGINES, eventually, openMatterCompany, type MatterCompany } from './pelago-matter-stop.test-fixture'
import { registerExecutionApprovalWaiter } from './pelago-exec-approval-registry'
import { clearStoppedTaskChatsForTests, isStoppedTaskChat } from './pelago-stopped-task-chats'
import { sendWorkMessageToBot } from './pelago-work-message'

const pageAnswers = (port: number): Promise<boolean> =>
  fetch(`http://127.0.0.1:${port}/`).then(({ ok }) => ok, () => false)

let company: MatterCompany | undefined
beforeEach(() => {
  const warn = console.warn
  // The app's other stores answer from a worker thread that only the built app has.
  vi.spyOn(console, 'warn').mockImplementation((...args) => {
    if (String(args[0]).includes('pelago-org') || String(args[0]).includes('pelago-pipelines')) {
      warn(...args)
    }
  })
})
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})
const open = async (agent: StandInAgent): Promise<MatterCompany> => (company = await openMatterCompany(agent))

/** Nora hands on to Ben, Ben to Kim; all three are at work, each with a command that will write a file. */
async function threeLevels(c: MatterCompany) {
  const control = await c.startControl()
  const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
  const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), top.chat)
  const low = await c.handOut('ben', 'kim', 'Print', c.works('low.txt'), mid.chat)
  await c.commandsRun(4)
  return { control, top, mid, low }
}

const nothingWritten = (c: MatterCompany, ...files: string[]): void => {
  for (const file of files) {
    expect(c.isThere(file), file).toBe(false)
  }
}

// The stand-ins are found with `ps`.
describe.skipIf(process.platform === 'win32').each(ENGINES)('a stopped matter on %s', (_name, agent) => {
  it('ends three levels with all their commands, and nothing else', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const { control, top, mid, low } = await threeLevels(c)
    expect(c.orgStore.getDelegation(low.delegationId)).toMatchObject({ parentDelegationId: mid.delegationId, depth: 3 })

    const stop = await c.stop(top.delegationId)
    expect(stop.stillRunning).toEqual([])
    expect(stop.stopped.map(({ title, who }) => `${title} ${who}`)).toEqual(['Posters Ben', 'Print Kim'])
    for (const { chat } of [top, mid, low]) {
      expect(c.running(chat)).toBe(false)
    }
    await c.commandsRun(1)
    await c.letCommandsWrite()
    nothingWritten(c, 'top.txt', 'mid.txt', 'low.txt')
    expect(c.running(control)).toBe(true)
    expect([top, mid, low].map((task) => c.status(task.delegationId))).toEqual(['canceled', 'canceled', 'canceled'])
    expect(matterStopMarkOf(c.orgStore.getDelegation(top.delegationId)!)).toMatchObject({ done: true })

    // Stopping it once more changes nothing and harms nobody.
    const told = c.events.length
    expect(await c.stop(top.delegationId)).toMatchObject({ stopped: [], stillRunning: [] })
    expect(c.events.length).toBe(told)
    expect(c.running(control)).toBe(true)
  })

  it('ends a web page that stayed up after its turn', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const port = await freePort()
    const task = await c.handOut(null, 'nora', 'Menu page', `[[shows ${port}]]`)
    await eventually(async () => expect(await pageAnswers(port)).toBe(true), 20_000)
    // The turn that started it is over, and the page is still there.
    await eventually(() => expect(c.host.publishedWork(task.chat)?.working).not.toBe(true), 20_000)
    expect(await pageAnswers(port)).toBe(true)

    expect((await c.stop(task.delegationId)).stillRunning).toEqual([])
    await eventually(async () => expect(await pageAnswers(port)).toBe(false))
    expect(c.running(task.chat)).toBe(false)
  })

  it('takes no result that comes later, and wakes nobody with it', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), top.chat)
    await c.working(mid.chat)
    const stopping = c.stop(top.delegationId)
    const late = c.org.supervisor
      .report({ callerBot: c.bot('ben'), callerSessionId: mid.chat, delegationId: mid.delegationId, summary: 'Posters are ready.' })
      .then(() => 'taken', () => 'refused')
    await Promise.all([stopping, late])
    await c.org.supervisor
      .report({ callerBot: c.bot('ben'), callerSessionId: mid.chat, delegationId: mid.delegationId, summary: 'Again.' })
      .then(() => expect.unreachable(), () => undefined)
    expect(c.status(mid.delegationId)).toBe('canceled')

    // A sub-agent's result, or any other word Pelago passes on: it reaches neither that chat nor the employee's own.
    const sent = await sendWorkMessageToBot(c.runtime, c.bot('nora'), top.chat, 'Ben is done.')
    expect(sent.delivered).toBe(false)
    expect((await c.texts(top.chat)).filter((text) => /ready|done\./.test(text))).toEqual([])
    expect([top.chat, mid.chat, c.bot('nora').chatSessionId!].map(c.running)).toEqual([false, false, false])
  })

  it('catches what is handed out at that very moment', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const control = await c.startControl()
    const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
    await c.commandsRun(2)
    const opening = Promise.withResolvers<void>()
    const stopped = Promise.withResolvers<void>()
    c.hooks.beforeStart = async () => {
      opening.resolve()
      await stopped.promise
    }
    const handingOut = c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), top.chat).catch((error: Error) => error)
    await opening.promise
    await c.stop(top.delegationId)
    c.hooks.beforeStart = undefined
    stopped.resolve()
    await handingOut
    // And once more, now that the chat is closed.
    await expect(c.handOut('nora', 'ben', 'Flyers', c.works('late.txt'), top.chat)).rejects.toThrow(/was stopped/)
    await c.commandsRun(1)
    await c.letCommandsWrite()
    nothingWritten(c, 'top.txt', 'mid.txt', 'late.txt')
    expect(c.running(control)).toBe(true)
    expect(c.orgStore.listTasksBelow([top.delegationId]).map(({ status }) => status)).toEqual(['canceled'])
    expect(c.orgStore.listDelegations({ botId: 'ben' }).filter(({ title }) => title === 'Flyers')).toEqual([])
  })

  it('finishes after a restart what the end of the app cut short', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const { control, top, mid, low } = await threeLevels(c)
    // The app ended right after the first write of the stop.
    const at = Date.now()
    c.orgStore.updateDelegation(
      top.delegationId,
      { status: 'canceled', settledAt: at, resultJson: JSON.stringify({ matterStop: { at, byBotId: null, done: false } }) },
      at
    )
    clearStoppedTaskChatsForTests()
    await c.startApp().reconcileOnStartup()
    expect([top, mid, low].map((task) => c.status(task.delegationId))).toEqual(['canceled', 'canceled', 'canceled'])
    await c.commandsRun(1)
    await c.letCommandsWrite()
    nothingWritten(c, 'top.txt', 'mid.txt', 'low.txt')
    expect(c.running(control)).toBe(true)
    expect(c.orgStore.listUnfinishedMatterStops()).toEqual([])
    expect(isStoppedTaskChat(low.chat)).toBe(true)
  })

  it('ends a part that waits for a yes: its sheet, its question and its chat', { timeout: 60_000 }, async () => {
    const c = await open(agent)
    const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), top.chat)
    await c.working(mid.chat)
    const sheet = await c.org.createProposal({
      actorBotId: 'ben', actorBotName: 'Ben', delegationId: mid.delegationId, action: 'exec.shell', targetId: 'push',
      summary: 'Publish the posters', payloadJson: JSON.stringify({ sessionId: mid.chat })
    })
    const waiter = registerExecutionApprovalWaiter({
      proposalId: sheet.proposalId, sessionId: mid.chat, botId: 'ben', delegationId: mid.delegationId,
      action: 'exec.shell', fingerprint: 'f'
    })
    await c.org.supervisor.askQuestion({
      callerBot: c.bot('ben'), callerSessionId: mid.chat, delegationId: mid.delegationId, question: 'Which size?'
    })
    const [question] = c.orgStore.listDelegationQuestions({ delegationId: mid.delegationId, openOnly: true })

    const stop = await c.stop(top.delegationId)
    expect(await waiter.promise).toMatchObject({ approved: false })
    expect(c.orgStore.getProposal(sheet.proposalId)?.status).toBe('rejected')
    expect(c.orgStore.getDelegationQuestion(question!.questionId)?.status).toBe('canceled')
    expect(stop.stillRunning).toEqual([])
    expect(stop.stopped.map(({ kind }) => kind).toSorted()).toEqual(['question', 'sheet', 'task'])
  })
})

describe.skipIf(process.platform === 'win32').each(ENGINES.filter(([, agent]) => agent !== 'pelago-direct'))(
  'a command that goes on past its turn on %s',
  (_name, agent) => {
    it('ends with the matter, though its part was handed in already', { timeout: 60_000 }, async () => {
      const c = await open(agent)
      const control = await c.startControl()
      const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
      const mid = await c.handOut('nora', 'ben', 'Posters', '[[writes mid.txt]]', top.chat)
      await eventually(() => expect(c.status(mid.delegationId)).toBe('submitted'))
      await c.commandsRun(3)

      const stop = await c.stop(top.delegationId)
      expect(stop.kept.map(({ title }) => title)).toEqual(['Posters'])
      expect(c.orgStore.getDelegation(mid.delegationId)?.summary).toBe('Done.')
      await c.commandsRun(1)
      await c.letCommandsWrite()
      nothingWritten(c, 'top.txt', 'mid.txt')
      expect(c.running(control)).toBe(true)
    })
  }
)
