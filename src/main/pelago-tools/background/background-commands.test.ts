// A turn that ends while its command runs on is not the end of the work, and the employee is woken when the command ends.
import { writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sessionWaitsForOwnWork } from '../../bots/pelago-org/pelago-session-open-work'
import { backgroundCommandsOf } from './background-commands'
import { finishedJobChats } from '../../bots/bot-finished-job-chats'
import { ENGINES, eventually } from '../../bots/pelago-org/pelago-matter-stop.test-fixture'
import type { StandInAgent } from '../../bots/bot-finished-job-chats.test-fixture'
import { standInRules } from '../../bots/bot-finished-job-engines.test-fixture'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { nextToolResultMessage, stopToolRequestsOfSession, toolEntranceTurnEnded } from '../entrance/tool-entrance-runtime'
import { BACKGROUND_COMMAND_TIMES } from './background-command-follow'
import { openCommandCompany, type CommandCompany } from './background-commands.test-fixture'

const SLOW = { timeout: 120_000 }
const times = { ...BACKGROUND_COMMAND_TIMES }
/** Those that Pelago has to wake; Antigravity goes on by itself. */
const WOKEN = ENGINES.filter(([, agent]) => agent !== 'antigravity')
let company: CommandCompany | undefined
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(async () => {
  Object.assign(BACKGROUND_COMMAND_TIMES, times)
  await company?.close()
  company = undefined
  standInRules.current = null
  vi.restoreAllMocks()
})
const open = async (agent: StandInAgent): Promise<CommandCompany> => (company = await openCommandCompany(agent))
const rows = (c: CommandCompany) => c.orgRemote.listUndeliveredToolTickets()

// The commands are found with `ps`.
describe.skipIf(process.platform === 'win32')('a command that runs on after its turn', () => {
  it.each(ENGINES)('on %s: keeps the task open, and its end lets the employee go on, once', SLOW, async (_name, agent) => {
    const c = await open(agent)
    const task = await c.handOutRunning('cups')
    expect(c.status(task.delegationId)).toBe('in_progress')
    expect(await c.messages(task.chat)).toEqual([])
    c.pass(91_000)
    expect(await finishedJobChats(c.runtime, [task.chat])).toEqual(new Set())
    await eventually(async () => expect(await rows(c)).toMatchObject([{ sessionId: task.chat, phase: 'working' }]))
    const before = c.turnsEnded(task.chat)

    c.endCommand('cups')
    await c.afterTurns(task.chat, before + 1)
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    const told = await c.messages(task.chat)
    expect(told).toHaveLength(agent === 'antigravity' ? 0 : 1)
    if (agent === 'antigravity') {
      expect(c.engineNotes().filter(({ event }) => event === 'woke')).toHaveLength(1)
    } else {
      expect(told[0]).toContain('found cups')
      expect(told[0]).not.toContain('with an error')
    }
    await eventually(async () => expect(await rows(c)).toEqual([]))
    expect(c.turnsEnded(task.chat)).toBe(before + 1)
  })

  // Codex tells of such a command before it was let run, with no process; it was taken for over with its turn.
  const openAsking = (kind: 'allow' | 'refuse') => {
    standInRules.current = {
      covers: () => true,
      answer: async () => (kind === 'allow' ? { kind } : { kind, reason: 'Not now.' }),
      ended: () => {}
    }
    return open('codex')
  }
  const stateOfCommand = async (chat: string): Promise<unknown> => {
    const page = await getStructuredAgentSessionHost()!.history({ sessionId: chat, direction: 'tail' })
    const calls = page.ok ? page.page.items.flatMap(({ body }) => (body.kind === 'tool-call' ? [body.state] : [])) : []
    return calls.at(-1)
  }

  it('on Codex: a command it had to ask for keeps the task open too, and its end wakes the employee once', SLOW, async () => {
    const c = await openAsking('allow')
    const task = await c.handOut(null, 'nora', 'Cups', 'look up [[asks cups]]')
    await c.afterTurns(task.chat, 1)
    expect(backgroundCommandsOf(task.chat)).toHaveLength(1)
    expect(c.status(task.delegationId)).toBe('in_progress')
    expect(await stateOfCommand(task.chat)).toBe('running')
    c.endCommand('cups')
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    const told = await c.messages(task.chat)
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('found cups')
    expect(await stateOfCommand(task.chat)).toBe('completed')
  })

  it('on Codex: stopping the matter ends such a command', SLOW, async () => {
    const c = await openAsking('allow')
    const task = await c.handOut(null, 'nora', 'Cups', 'look up [[asks cups]]')
    await c.afterTurns(task.chat, 1)
    expect(await c.waiters()).toBe(1)
    await c.stop(task.delegationId)
    await eventually(async () => expect(await c.waiters()).toBe(0))
    expect(c.status(task.delegationId)).toBe('canceled')
    expect(await c.messages(task.chat)).toEqual([])
  })

  it('on Codex: a command that was refused holds nothing open', SLOW, async () => {
    const c = await openAsking('refuse')
    const task = await c.handOut(null, 'nora', 'Cups', 'look up [[asks cups]]')
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    expect(backgroundCommandsOf(task.chat)).toEqual([])
    expect(await c.messages(task.chat)).toEqual([])
  })

  it.each(WOKEN)('on %s: in the owner\u2019s own chat the employee keeps its word too, also when the command failed', SLOW, async (_name, agent) => {
    const c = await open(agent)
    const chat = await c.openChat(c.bot('nora'), c.bot('nora').chatSessionId!)
    await c.leaveRunning(chat, ['cups'])
    c.endCommand('cups', 'fail')
    await eventually(async () => expect(await c.messages(chat)).toHaveLength(1))
    const [told] = await c.messages(chat)
    expect(told).toContain('failed')
    expect(told).toContain('found cups')
  })

  it.each(WOKEN)('on %s: several that ended meanwhile make one message', SLOW, async (_name, agent) => {
    const c = await open(agent)
    const chat = await c.openChat(c.bot('nora'), c.bot('nora').chatSessionId!)
    await c.leaveRunning(chat, ['cups', 'plates'])
    const before = c.turnsEnded(chat)
    // While all automatic work is stopped nobody is woken; here the employee is only away for a moment.
    c.bot('nora').paused = true
    c.endCommand('cups')
    c.endCommand('plates')
    await eventually(async () => expect((await rows(c)).map(({ phase }) => phase)).toEqual(['settled', 'settled']))
    c.bot('nora').paused = false
    await c.ask(chat, 'hello')
    // The turn for the owner’s word, and for an engine that did not look in it, the one Pelago opens.
    await c.afterTurns(chat, before + (agent === 'pelago-direct' ? 1 : 2))
    const told = await c.messages(chat)
    if (agent === 'pelago-direct') {
      // The turn for the owner's word has read both already.
      expect(told).toEqual([])
      return
    }
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('found cups')
    expect(told[0]).toContain('found plates')
  })

  it('on Antigravity: when the engine does not go on by itself, the employee is told', SLOW, async () => {
    const c = await open('antigravity')
    BACKGROUND_COMMAND_TIMES.selfWakeMs = 0
    writeFileSync(`${c.folder}/sleeps`, '')
    const task = await c.handOutRunning('cups')
    c.endCommand('cups')
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    expect(await c.messages(task.chat)).toHaveLength(1)
  })

  it.each([
    ['Pelago Direct', 'pelago-direct', '[[shows 18231]]'],
    ['Antigravity', 'antigravity', '[[keeps page]]'],
    ['Codex', 'codex', '[[keeps page]]']
  ] as const)('on %s: a program that is meant to stay holds nothing open', SLOW, async (_name, agent, order) => {
    const c = await open(agent)
    const task = await c.handOut(null, 'nora', 'Page', `show it ${order}`)
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    expect(await rows(c)).toEqual([])
    expect(await c.messages(task.chat)).toEqual([])
  })

  it.each(ENGINES)('on %s: a report by the employee itself counts, and nobody is woken afterwards', SLOW, async (_name, agent) => {
    const c = await open(agent)
    const task = await c.handOutRunning('cups')
    await c.org.supervisor.report({ delegationId: task.delegationId, callerBot: c.bot('nora'), callerSessionId: task.chat, summary: 'All done.' })
    expect(c.status(task.delegationId)).toBe('submitted')
    const before = c.engineNotes().filter(({ event }) => event === 'prompt').length
    c.endCommand('cups')
    await eventually(async () => expect(await rows(c)).toEqual([]), 60_000)
    expect(await c.messages(task.chat)).toEqual([])
    expect(c.engineNotes().filter(({ event }) => event === 'prompt')).toHaveLength(before)
  })

  it.each(ENGINES)('on %s: a stopped matter ends the command, and nobody hears of it', SLOW, async (_name, agent) => {
    const c = await open(agent)
    const task = await c.handOutRunning('cups')
    await c.stop(task.delegationId)
    await eventually(async () => expect(await rows(c)).toEqual([]))
    c.endCommand('cups')
    await eventually(async () => expect(await c.waiters()).toBe(0))
    expect(c.status(task.delegationId)).toBe('canceled')
    expect(await c.messages(task.chat)).toEqual([])
  })

  it.each(ENGINES)('on %s: after a restart the employee is told once that it was cut off', SLOW, async (_name, agent) => {
    const c = await open(agent)
    const task = await c.handOutRunning('cups')
    await eventually(async () => expect(await rows(c)).toHaveLength(1))
    await c.restart()
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    const told = await c.messages(task.chat)
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('Pelago was restarted')
    expect((await getStructuredAgentSessionHost()!.restartResume.list()).map(({ sessionId }) => sessionId)).toEqual([])
    await c.restart()
    expect(await c.messages(task.chat)).toHaveLength(1)
  })

  it('on Codex: the employee hears that the engine was lost with its command', SLOW, async () => {
    const c = await open('codex')
    const task = await c.handOutRunning('cups')
    const engine = c.engineNotes().findLast(({ event, role }) => event === 'start' && role === 'nora')!
    process.kill(engine.pid, 'SIGKILL')
    await eventually(async () => expect(await c.messages(task.chat)).toHaveLength(1), 60_000)
    expect((await c.messages(task.chat))[0]).toContain('ended unexpectedly')
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    c.endCommand('cups')
  })

  it('on Codex: after the owner’s Stop nobody is woken, until the owner speaks again', SLOW, async () => {
    const c = await open('codex')
    const chat = await c.openChat(c.bot('nora'), c.bot('nora').chatSessionId!)
    await c.leaveRunning(chat, ['cups'])
    // As the host tells it when a turn was stopped and the engine, with its command, went on.
    toolEntranceTurnEnded(c.runtime, chat, 'stopped-turn', { outcome: 'cancellation' })
    await eventually(async () => expect(await rows(c)).toEqual([]))
    c.endCommand('cups')
    await eventually(() => expect(backgroundCommandsOf(chat)[0]?.outcome).toBeTruthy())
    expect(sessionWaitsForOwnWork(c.runtime, chat)).toBe(false)
    expect(await c.messages(chat)).toEqual([])
    await c.ask(chat, 'go on')
    await eventually(async () => expect(await c.messages(chat)).toHaveLength(1))
  })

  it('on Pelago Direct: a command that takes longer than the employee waits is not ended', SLOW, async () => {
    const c = await open('pelago-direct')
    const task = await c.handOut(null, 'nora', 'Cups', 'look up [[slow cups]]')
    await c.afterTurns(task.chat, 1)
    expect(c.status(task.delegationId)).toBe('in_progress')
    expect(await c.waiters()).toBeGreaterThan(0)
    c.endCommand('cups')
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    const told = await c.messages(task.chat)
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('found cups')
    expect(told[0]).not.toContain('Timed out')
  })

  it.each(WOKEN)('on %s: the time limit of a run ends the command too, and nobody is woken', SLOW, async (_name, agent) => {
    const c = await open(agent)
    const chat = await c.openChat(c.bot('nora'))
    await c.leaveRunning(chat, ['cups'])
    stopToolRequestsOfSession(chat)
    await eventually(async () => expect(await rows(c)).toEqual([]))
    if (agent === 'pelago-direct') {
      await eventually(async () => expect(await c.waiters()).toBe(0))
    }
    c.endCommand('cups')
    await eventually(async () => expect(await c.waiters()).toBe(0))
    expect(await nextToolResultMessage(chat, 0)).toBeNull()
    expect(await c.messages(chat)).toEqual([])
  })

  it('on Codex: a command that takes very long is asked about once, and then holds nothing', SLOW, async () => {
    const c = await open('codex')
    BACKGROUND_COMMAND_TIMES.askAfterMs = 0
    const task = await c.handOut(null, 'nora', 'Cups', 'look up [[runs cups]]')
    await eventually(() => expect(c.status(task.delegationId)).toBe('submitted'))
    const told = await c.messages(task.chat)
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('still runs in the background')
    expect(await c.waiters()).toBe(1)
    // The task is handed in, so its late end wakes nobody.
    c.endCommand('cups')
    await eventually(async () => expect(await c.waiters()).toBe(0))
    await eventually(async () => expect(await rows(c)).toEqual([]))
    expect(await c.messages(task.chat)).toHaveLength(1)
  })

  it.each(WOKEN)('on %s: a scheduled run and a workflow\u2019s step go on in the turn that the end of the command opens', SLOW, async (_name, agent) => {
    const c = await open(agent)
    const chat = await c.openChat(c.bot('nora'))
    const since = Date.now() - 1
    const waiting = new AbortController()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the engine's own register of steps that wait.
    const { sessions } = c.pipelines.engine as unknown as {
      sessions: { waitForTurn: (...args: unknown[]) => Promise<{ ok: boolean; text: string }> }
    }
    let isStepOver = false
    const step = sessions.waitForTurn('run-1', 'nora', chat, 600_000, waiting.signal).then((end) => ((isStepOver = true), end))
    await c.leaveRunning(chat, ['cups'])
    const next = nextToolResultMessage(chat, since, waiting.signal)
    expect(isStepOver).toBe(false)
    c.endCommand('cups')
    expect(await next).toMatchObject({ sessionId: chat })
    expect(await step).toMatchObject({ ok: true })
    expect(await nextToolResultMessage(chat, since, waiting.signal)).toBeNull()
    expect(await c.messages(chat)).toHaveLength(1)
  })
})
