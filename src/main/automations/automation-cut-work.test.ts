// Runs of schedules and events that end for good: stopped while the end of the app had cut them off, over their own
// limit, or with their schedule deleted. On the real stores, chat host, supervisor, automation service and engines that
// are real processes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StandInAgent } from '../bots/bot-finished-job-chats.test-fixture'
import { finishedJobChats } from '../bots/bot-finished-job-chats'
import { ENGINES, eventually } from '../bots/pelago-org/pelago-matter-stop.test-fixture'
import { clearStoppedTaskChatsForTests } from '../bots/pelago-org/pelago-stopped-task-chats'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { openScheduledCompany, type ScheduledCompany } from './automation-emergency-stop-running.test-fixture'
import { startAutomationRunWatchdog } from './run-history/automation-run-watchdog'
import { createRuntimeAutomationLimitsWiring } from './run-history/runtime-automation-limits-wiring'

let company: ScheduledCompany | undefined
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})
const open = async (agent: StandInAgent = 'codex'): Promise<ScheduledCompany> => (company = await openScheduledCompany(agent))
const offered = async (): Promise<string[]> =>
  (await getStructuredAgentSessionHost()!.restartResume.list()).map(({ sessionId }) => sessionId).sort()
const restart = async (c: ScheduledCompany): Promise<void> => {
  await c.quit()
  clearStoppedTaskChatsForTests()
  await c.startAgain()
}

// The stand-ins are found with `ps`.
describe.skipIf(process.platform === 'win32')('a run that ended for good', () => {
  it.each(ENGINES)('on %s: "stop all" also ends what an earlier end of the app had cut off, and nothing of the owner\'s', { timeout: 90_000 }, async (_name, agent) => {
    const c = await open(agent)
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'))
    const chat = await c.chatOfRun(run.id)
    const part = await c.handOut('nora', 'ben', 'Posters', c.works('part.txt'), chat)
    const mine = await c.handOut(null, 'kim', 'Invoice', c.works('mine.txt'))
    await c.commandsRun(3)
    await restart(c)
    expect(await offered()).toEqual([chat, part.chat, mine.chat].sort())
    expect((await c.stopAll()).ok).toBe(true)
    expect(await offered()).toEqual([mine.chat])
    expect((await c.resume()).ok).toBe(true)
    expect(await offered()).toEqual([mine.chat])
    const answer = await getStructuredAgentSessionHost()!.restartResume.continueAfterRestart([chat, part.chat, mine.chat], 'owner')
    expect(answer.continued).toEqual([{ sessionId: mine.chat, outcome: 'continued' }])
    await c.commandsRun(0)
  })

  it('a stop that lets runs finish only holds them back: they are offered again once it is over', { timeout: 60_000 }, async () => {
    const c = await open()
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'))
    const chat = await c.chatOfRun(run.id)
    await c.commandsRun(1)
    await restart(c)
    await c.stopAll(false)
    expect(await offered()).toEqual([])
    await c.resume()
    expect(await offered()).toEqual([chat])
  })

  it('a stopped run in an employee\'s main chat is not offered, the owner\'s own turn there is', { timeout: 60_000 }, async () => {
    const c = await open()
    const nora = await c.openChat(c.bot('nora'), c.bot('nora').chatSessionId!)
    const ben = await c.openChat(c.bot('ben'), c.bot('ben').chatSessionId!)
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'), 'chat')
    await c.chatOfRun(run.id)
    await c.ask(ben, c.works('mine.txt'))
    await c.commandsRun(2)
    await restart(c)
    expect(await offered()).toEqual([nora, ben].sort())
    await c.stopAll()
    await c.resume()
    expect(await offered()).toEqual([ben])
  })

  it.each(ENGINES)('on %s: a run over its time limit ends with what it handed on', { timeout: 90_000 }, async (_name, agent) => {
    const c = await open(agent)
    const mine = await c.handOut(null, 'kim', 'Invoice', c.works('mine.txt'))
    const run = await c.startRun('nora', 'Morning check', c.works('run.txt'))
    const chat = await c.chatOfRun(run.id)
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), chat)
    const low = await c.handOut('ben', 'kim', 'Print', c.works('low.txt'), mid.chat)
    await c.commandsRun(4)
    const { watchdog } = createRuntimeAutomationLimitsWiring({
      runtime: c.runtime, store: c.automationStore, getService: () => c.service, resolveRunTerminal: () => null
    })
    const told = vi.fn()
    startAutomationRunWatchdog({
      automation: { ...run.automation, maxRunDurationMinutes: 0.001 },
      run: c.runOf(run.id),
      bot: c.bot('nora'),
      deps: { ...watchdog, notifyOwner: told }
    })
    await eventually(() => expect(told).toHaveBeenCalledTimes(1))
    expect(c.runOf(run.id)).toMatchObject({ status: 'dispatch_failed', errorCode: 'runDurationCapExceeded' })
    expect([mid, low, mine].map((task) => c.status(task.delegationId))).toEqual(['canceled', 'canceled', 'in_progress'])
    expect(c.orgStore.getDelegation(mid.delegationId)?.feedback).toContain('duration limit')
    await c.commandsRun(1)
    expect([chat, mid.chat, low.chat, mine.chat].map(c.running)).toEqual([false, false, false, true])
    // Nothing of it is taken up when the app starts again.
    await restart(c)
    expect(await offered()).toEqual([mine.chat])
  })

  it('the engine of a finished run ends early also when its schedule was deleted, unless a person spoke there', { timeout: 60_000 }, async () => {
    const c = await open()
    const quiet = await c.startRun('nora', 'Morning check', 'look at the shop')
    const spoken = await c.startRun('ben', 'Evening check', 'look at the shop')
    await eventually(() => expect([quiet, spoken].map(({ id }) => c.runOf(id).status)).toEqual(['completed', 'completed']))
    const chats = [quiet, spoken].map(({ id }) => c.runOf(id).chatSessionId!)
    await c.ask(chats[1]!, 'and the flyers?')
    await c.settled(chats[1]!, 2)
    for (const { automation } of [quiet, spoken]) {
      c.automationStore.deleteAutomation(automation.id)
    }
    expect(c.automationStore.listAutomationRuns()).toEqual([])
    expect([...(await finishedJobChats(c.runtime, chats))]).toEqual([chats[0]])
  })
})
