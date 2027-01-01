// "Stop all" with "also stop what runs": every automatic run ends with all that was handed out from it, and nothing of the
// owner's does. On the real stores, chat host, supervisor, automation service and engines that are real processes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { matterStopMarkOf } from '../../shared/ztc-bots/pelago-matter-stop-contract'
import { ZtcEventsStore } from '../bots/ztc-events/ztc-events-store'
import { ENGINES, eventually, startWorkflow } from '../bots/pelago-org/pelago-matter-stop.test-fixture'
import type { StandInAgent } from '../bots/bot-finished-job-chats.test-fixture'
import { openScheduledCompany, type ScheduledCompany } from './automation-emergency-stop-running.test-fixture'
import { resumeEmergencyStopReplayOnStartup } from './emergency-stop/automation-emergency-stop-actions'
import { isAutomaticSessionOrigin } from './emergency-stop/automation-emergency-stop-session-origin'
import { readTurnsOfMessages } from './emergency-stop/automation-run-chat-turns'
import { automationRunOperationId } from './launch/automation-run-operation'

let company: ScheduledCompany | undefined
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})
const open = async (agent: StandInAgent = 'codex'): Promise<ScheduledCompany> => (company = await openScheduledCompany(agent))
const statuses = (c: ScheduledCompany, ...tasks: { delegationId: string }[]) => tasks.map((task) => c.status(task.delegationId))
const counts = (result: Awaited<ReturnType<ScheduledCompany['stopAll']>>) => (result.ok ? result.stoppedRunningCounts : null)

// The stand-ins are found with `ps`.
describe.skipIf(process.platform === 'win32')('everything stopped while automatic work runs', () => {
  it.each(ENGINES)('on %s: a run ends with its tasks at every level, the owner\'s go on', { timeout: 60_000 }, async (_name, agent) => {
    const c = await open(agent)
    const control = await c.startControl()
    const mine = await c.handOut(null, 'kim', 'Invoice', c.works('mine.txt'))
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'))
    const chat = await c.chatOfRun(run.id)
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), chat)
    const low = await c.handOut('ben', 'kim', 'Print', c.works('low.txt'), mid.chat)
    await c.commandsRun(5)
    await c.org.supervisor.askQuestion({
      callerBot: c.bot('kim'), callerSessionId: low.chat, delegationId: low.delegationId, question: 'Which paper?'
    })
    c.reminders.push({ id: 'once', name: 'Ask the printer', enabled: true, once: {}, bot: { botId: 'kim', chat: { sessionId: low.chat } } })

    const stop = await c.stopAll()
    expect(counts(stop)).toMatchObject({ automations: 1, tasks: 2 })
    expect(stop).not.toHaveProperty('stillRunning')
    expect(statuses(c, mid, low, mine)).toEqual(['canceled', 'canceled', 'in_progress'])
    expect(c.runOf(run.id)).toMatchObject({ status: 'dispatch_failed', errorCode: 'stopped' })
    expect(c.orgStore.listDelegationQuestions({ openOnly: true })).toEqual([])
    expect(c.orgStore.getDelegation(mid.delegationId)?.feedback).toBe('Stopped because all automatic runs were stopped.')
    // A reminder starts nothing while all is stopped, and resuming asks about it: nobody throws it away.
    expect(c.reminders.map(({ id, enabled }) => `${id} ${enabled}`)).toEqual(['once true'])
    await c.commandsRun(2)
    expect([chat, mid.chat, low.chat].map(c.running)).toEqual([false, false, false])
    expect([control, mine.chat].map(c.running)).toEqual([true, true])

    // Twice in a row changes nothing, and resuming starts none of it again.
    expect(counts(await c.stopAll())).toMatchObject({ automations: 0, tasks: 0 })
    expect((await c.resume()).ok).toBe(true)
    await c.letCommandsWrite()
    expect(['run.txt', 'mid.txt', 'low.txt'].filter(c.isThere)).toEqual([])
    expect(statuses(c, mid, low)).toEqual(['canceled', 'canceled'])
    expect([chat, mid.chat, low.chat].map(c.running)).toEqual([false, false, false])
  })

  it('a stop that lets runs finish leaves them and their tasks alone', { timeout: 60_000 }, async () => {
    const c = await open()
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'))
    const part = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), await c.chatOfRun(run.id))
    await c.commandsRun(2)
    expect(counts(await c.stopAll(false))).toBeUndefined()
    expect([c.runOf(run.id).status, ...statuses(c, part)]).toEqual(['dispatched', 'in_progress'])
    await c.commandsRun(2)
  })

  it('a run the owner started goes on with its tasks', { timeout: 60_000 }, async () => {
    const c = await open()
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'), 'new', true)
    const chat = await c.chatOfRun(run.id)
    const part = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), chat)
    await c.commandsRun(2)
    expect(counts(await c.stopAll())).toMatchObject({ automations: 0, tasks: 0 })
    expect([c.runOf(run.id).status, ...statuses(c, part)]).toEqual(['dispatched', 'in_progress'])
    await c.commandsRun(2)
    // A restart takes it up again, as it does the owner's other work.
    expect(await isAutomaticSessionOrigin(c.runtime, part.chat)).toBe(false)
  })

  it('in an employee\'s main chat only the run\'s own turn and tasks end', { timeout: 60_000 }, async () => {
    const c = await open()
    const home = await c.openChat(c.bot('nora'), c.bot('nora').chatSessionId!)
    await c.ask(home, 'hello')
    await c.settled(home, 1)
    const before = await c.handOut('nora', 'ben', 'For the owner', c.works('before.txt'), home)
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'), 'chat')
    expect(await c.chatOfRun(run.id)).toBe(home)
    await c.commandsRun(2)
    const batch = { batchId: 'b-1', issuerBot: c.bot('nora'), issuerSessionId: home, body: c.works('during.txt') }
    const during = await c.org.supervisor.dispatch({ ...batch, toBot: 'kim', title: 'Of the run', notifyPolicy: 'batch_all' })
    await c.commandsRun(3)

    expect(counts(await c.stopAll())).toMatchObject({ automations: 1, tasks: 1 })
    expect(statuses(c, before, during)).toEqual(['in_progress', 'canceled'])
    await c.commandsRun(1)
    // Nobody is woken in the main chat to hear that the batch is through.
    await c.org.supervisor.sweepStalledDelegations()
    expect(c.orgStore.listPendingBatchScopes()).toEqual([])
    // The owner speaks to the same chat as before.
    await c.ask(home, 'and now?')
    await eventually(async () => expect(await c.texts(home)).toContain('and now?'))
  })

  it('a run that waits behind the owner\'s turn is taken out of the queue, the owner\'s turn goes on', { timeout: 60_000 }, async () => {
    const c = await open()
    const home = await c.openChat(c.bot('nora'), c.bot('nora').chatSessionId!)
    await c.ask(home, c.works('owner.txt'))
    await c.commandsRun(1)
    const mine = await c.handOut('nora', 'ben', 'For the owner', c.works('part.txt'), home)
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'), 'chat')
    await c.chatOfRun(run.id)
    const prompt = automationRunOperationId(c.runOf(run.id), 'run-message')
    const promptOf = () => readTurnsOfMessages(c.host, home, [prompt])
    expect(await promptOf()).toEqual({ turns: [], queued: [prompt] })
    expect(counts(await c.stopAll())).toMatchObject({ automations: 1, tasks: 0 })
    expect(statuses(c, mine)).toEqual(['in_progress'])
    expect(await promptOf()).toEqual({ turns: [], queued: [] })
    await c.commandsRun(2)
    expect(c.host.publishedWork(home)?.working).toBe(true)
  })

  it('tasks end that outlived their run, except what somebody asked for in its chat afterwards', { timeout: 60_000 }, async () => {
    const c = await open()
    const run = await c.startRun('nora', 'Morning check', 'look at the shop')
    await eventually(() => expect(c.runOf(run.id).status).toBe('completed'))
    const chat = c.runOf(run.id).chatSessionId!
    const left = await c.handOut('nora', 'ben', 'Posters', c.works('left.txt'), chat)
    await c.ask(chat, 'please also do the flyers')
    await c.settled(chat, 2)
    const asked = await c.handOut('nora', 'kim', 'Flyers', c.works('asked.txt'), chat)
    await c.commandsRun(2)
    expect(counts(await c.stopAll())).toMatchObject({ automations: 0, tasks: 1 })
    expect(statuses(c, left, asked)).toEqual(['canceled', 'in_progress'])
    await c.commandsRun(1)
  })

  it('a chat an event woke and an automatic workflow end with their tasks', { timeout: 60_000 }, async () => {
    const c = await open()
    const events = ZtcEventsStore.open(`${c.folder}/ztc-events.sqlite`)
    Object.defineProperty(c.runtime, 'ztcEvents', {
      value: { listDispatchesKeyset: async (filter: never) => events.listDispatchesKeyset(filter), engine: { emit: async () => {} }, onPipelineRunSettled: () => {} }
    })
    const startedAt = Date.now()
    const woken = await c.openChat(c.bot('nora'))
    const { runtimeBotChats } = await import('../bots/bot-chat-session')
    await runtimeBotChats(c.runtime).sendToSession('nora', woken, c.works('woken.txt'), { origin: 'connector' })
    events.appendDispatch({
      dispatchId: 'dsp-1', eventId: 'e-1', correlationId: 'e-1', ruleId: 'r-1', ruleName: 'New order', routeId: 'w', routeName: 'Wake',
      actionKind: 'wake_bot', status: 'ok', summary: '', metadata: { botId: 'nora', sessionId: woken, target: 'new_chat' }, startedAt, finishedAt: startedAt
    } as never)
    const fromEvent = await c.handOut('nora', 'ben', 'Order', c.works('order.txt'), woken)
    const { run, stepChat } = await startWorkflow(c, undefined, 'step.txt', 'schedule')
    const fromStep = await c.handOut('ben', 'kim', 'Colours', c.works('part.txt'), stepChat)
    await c.commandsRun(4)
    try {
      expect(counts(await c.stopAll())).toMatchObject({ pipelines: 1, tasks: 2 })
      expect(statuses(c, fromEvent, fromStep)).toEqual(['canceled', 'canceled'])
      expect(c.pipelineStore.getRun(run.runId)?.status).toBe('canceled')
      await c.commandsRun(0)
    } finally {
      events.dispose()
    }
  })

  it('a restart ends what it takes up no more, and finishes a stop it cut short', { timeout: 60_000 }, async () => {
    const c = await open()
    const mine = await c.handOut(null, 'kim', 'Invoice', c.works('mine.txt'))
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'))
    const chat = await c.chatOfRun(run.id)
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), chat)
    const asks = await c.handOut('nora', 'kim', 'Flyers', c.works('asks.txt'), chat)
    await c.commandsRun(4)
    await c.stopAll(false)
    // The app ends: no engine is left, and nobody finished the records.
    for (const id of [chat, mid.chat, asks.chat, mine.chat]) {
      await c.host.close(id, 'user-close')
    }
    for (const { delegationId } of [mid, asks, mine]) {
      c.orgStore.updateDelegation(delegationId, { status: 'in_progress', settledAt: null })
    }
    await c.org.supervisor.askQuestion({
      callerBot: c.bot('kim'), callerSessionId: asks.chat, delegationId: asks.delegationId, question: 'Which paper?'
    })
    const host = c.startApp()
    c.runtime.structuredAgentSessionLaunchContinuation.start()
    await host.reconcileOnStartup()
    await resumeEmergencyStopReplayOnStartup(c.runtime)
    // Kim's waits for an answer and can go on with it.
    expect(statuses(c, mid, asks, mine)).toEqual(['canceled', 'in_progress', 'in_progress'])
    expect(matterStopMarkOf(c.orgStore.getDelegation(mid.delegationId)!)).toMatchObject({ done: true, keepsReminders: true })
  })

  it('what could not be ended is named, and ended at the next start', { timeout: 60_000 }, async () => {
    const c = await open()
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'))
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), await c.chatOfRun(run.id))
    const low = await c.handOut('ben', 'kim', 'Print', c.works('low.txt'), mid.chat)
    await c.commandsRun(3)
    c.reminders.push({ id: 'once', name: 'Ask', enabled: true, once: {}, bot: { botId: 'kim', chat: { sessionId: low.chat } } })
    const update = c.orgRemote.updateDelegation
    c.orgRemote.updateDelegation = async (id, ...rest) => {
      if (id === low.delegationId) {
        throw new Error('database is locked')
      }
      return update(id, ...rest)
    }
    const stop = await c.stopAll()
    expect(stop.ok && stop.stillRunning?.map(({ title, who }) => `${title} ${who}`)).toEqual(['Print Kim'])
    await c.commandsRun(0)
    c.orgRemote.updateDelegation = update
    await c.startApp().reconcileOnStartup()
    expect(statuses(c, mid, low)).toEqual(['canceled', 'canceled'])
    expect(c.orgStore.listUnfinishedMatterStops()).toEqual([])
    expect(c.reminders).toHaveLength(1)
  })

  it('goes together with the stop of one matter at the same moment', { timeout: 60_000 }, async () => {
    const c = await open()
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'))
    const chat = await c.chatOfRun(run.id)
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), chat)
    const low = await c.handOut('ben', 'kim', 'Print', c.works('low.txt'), mid.chat)
    await c.commandsRun(3)
    const [one, all] = await Promise.all([c.stop(mid.delegationId), c.stopAll()])
    expect(one.stillRunning).toEqual([])
    expect(all).not.toHaveProperty('stillRunning')
    expect(statuses(c, mid, low)).toEqual(['canceled', 'canceled'])
    await c.commandsRun(0)
    expect(c.orgStore.listUnfinishedMatterStops()).toEqual([])
  })
})
