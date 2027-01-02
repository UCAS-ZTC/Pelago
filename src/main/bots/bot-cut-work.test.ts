// The app is closed while employees work and started again: what was not stopped is offered and resumed exactly once, and
// what was stopped or is done never again, whoever asks. On the real stores, chat record, list of work to resume,
// chat host, supervisor and engines that are real processes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { wasMatterStoppedAfterCut } from '../../shared/native-chat/transcript/continuation/native-chat-interrupted-continue'
import { DELEGATION_UPDATE_SOURCE } from '../../shared/ztc-bots/pelago-work-notice'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readTurnsOfMessages } from '../automations/emergency-stop/automation-run-chat-turns'
import { AgentSessionRecoveryCapsule } from '../runtime/agent-session/records/agent-session-recovery-capsule'
import { continueStructuredAgentSessionsAtLaunch } from '../runtime/agent-session/lifecycle/structured-agent-session-launch-continuation'
import { persistUpdateQuitRecoverySnapshot } from '../runtime/recovery/update-quit-recovery-snapshot'
import { STRUCTURED_AGENT_SESSION_UPDATE_RECOVERY_METHODS } from '../runtime/rpc/methods/structured-sessions/conversation/structured-agent-session-update-recovery'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { runtimeBotChats } from './bot-chat-session'
import { botMailOwner } from './bot-group-runtime'
import { endStoppedWorkOfKeptEngine, readCutWorkState } from './bot-cut-work'
import type { StandInAgent } from './bot-finished-job-chats.test-fixture'
import { createRuntimeHandedWorkRestartLaunchDeps } from './bot-handed-work-restart-runtime'
import { ENGINES, eventually, openMatterCompany, startWorkflow, type MatterCompany } from './pelago-org/pelago-matter-stop.test-fixture'
import { clearStoppedTaskChatsForTests } from './pelago-org/pelago-stopped-task-chats'

const CONTINUED = /^Pelago restarted/
let company: MatterCompany | undefined
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})
const open = async (agent: StandInAgent = 'codex'): Promise<MatterCompany> => (company = await openMatterCompany(agent))
const resume = () => getStructuredAgentSessionHost()!.restartResume
const offered = async (): Promise<string[]> => (await resume().list()).map(({ sessionId }) => sessionId).sort()
const saved = async (c: MatterCompany) => new AgentSessionRecoveryCapsule(c.folder).list(Date.now())
const wasContinued = async (c: MatterCompany, chat: string): Promise<number> =>
  (await c.texts(chat)).filter((text) => CONTINUED.test(text)).length
const restart = async (c: MatterCompany): Promise<void> => {
  await c.quit()
  clearStoppedTaskChatsForTests()
  await c.startAgain()
}
const atRest = (chat: string) =>
  eventually(() => expect(getStructuredAgentSessionHost()!.publishedWork(chat)?.working ?? false).toBe(false))

// The stand-ins are found with `ps`.
describe.skipIf(process.platform === 'win32')('work the end of the app cut off', () => {
  it.each(ENGINES)('on %s: a matter stopped while it waits to be resumed is taken from the list, the rest goes on once', { timeout: 90_000 }, async (_name, agent) => {
    const c = await open(agent)
    const top = await c.handOut(null, 'nora', 'Posters', c.works('top.txt'))
    const low = await c.handOut('nora', 'ben', 'Print', c.works('low.txt'), top.chat)
    const other = await c.handOut(null, 'kim', 'Flyers', c.works('other.txt'))
    await c.commandsRun(3)
    const all = [top.chat, low.chat, other.chat].sort()
    await restart(c)
    await c.commandsRun(0)
    expect(await offered()).toEqual(all)

    await c.stop(top.delegationId)
    const [offer] = await saved(c)
    expect((await saved(c)).map(({ sessionId }) => sessionId)).toEqual([other.chat])
    expect(await offered()).toEqual([other.chat])
    // The window still shows the three it read before; the click tells of one, and that one went on.
    const answer = await resume().continueAfterRestart(all, 'owner')
    expect(answer.continued).toEqual([{ sessionId: other.chat, outcome: 'continued' }])
    expect([...(answer.skipped ?? [])].sort()).toEqual([top.chat, low.chat].sort())
    expect([answer.sessions, answer.failed]).toEqual([[], []])
    await atRest(other.chat)
    expect(await Promise.all(all.map((chat) => wasContinued(c, chat)))).toEqual(all.map((chat) => (chat === other.chat ? 1 : 0)))
    expect([top.chat, low.chat].map(c.running)).toEqual([false, false])
    expect(await saved(c)).toEqual([])
    await restart(c)
    expect(await offered()).toEqual([])
    // An older version never took away what had gone on; the chat itself says so, without being opened.
    await new AgentSessionRecoveryCapsule(c.folder).record([offer!], Date.now())
    expect((await saved(c)).length).toBe(1)
    expect(await offered()).toEqual([])
    await eventually(async () => expect(await saved(c)).toEqual([]))

    // The owner writes in the stopped chat: a new order, which is done and, cut off, offered like any other.
    await c.ask(top.chat, c.works('new.txt'))
    await c.commandsRun(1)
    expect(await offered()).toEqual([])
    await restart(c)
    expect(await offered()).toEqual([top.chat])
    expect((await resume().continueAfterRestart(undefined, 'owner')).continued).toEqual([
      { sessionId: top.chat, outcome: 'continued' }
    ])
  })

  it.each(ENGINES)('on %s: what an older version or a stop cut short left behind is not taken up, by the start or by hand', { timeout: 90_000 }, async (_name, agent) => {
    const c = await open(agent)
    const stopped = await c.handOut(null, 'nora', 'Posters', c.works('stopped.txt'))
    const accepted = await c.handOut(null, 'ben', 'Print', c.works('accepted.txt'))
    const handedIn = await c.handOut(null, 'nora', 'Colours', c.works('in.txt'))
    const failed = await c.handOut(null, 'ben', 'Old', c.works('failed.txt'))
    const goesOn = await c.handOut(null, 'kim', 'Flyers', c.works('goes-on.txt'))
    await c.commandsRun(5)
    const before = Date.now()
    const settle = (id: string, status: 'canceled' | 'accepted' | 'submitted' | 'failed', settledAt: number) =>
      c.orgStore.updateDelegation(id, { status, settledAt }, settledAt)
    settle(failed.delegationId, 'failed', before - 1)
    await c.quit()
    clearStoppedTaskChatsForTests()
    expect((await saved(c)).length).toBe(5)
    const now = Date.now()
    settle(stopped.delegationId, 'canceled', now)
    settle(accepted.delegationId, 'accepted', now)
    settle(handedIn.delegationId, 'submitted', now)
    const host = await c.startAgain()
    const launch = await continueStructuredAgentSessionsAtLaunch({
      restartResume: host.restartResume,
      store: host.deps.store,
      startedAt: now,
      previousRunStartedAt: async () => before - 60_000,
      resumeWorkOnRestart: () => false,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the launch reads the runtime's public parts.
      handedWork: createRuntimeHandedWorkRestartLaunchDeps(c.runtime as never, host)
    })
    expect([...launch.continued]).toEqual([goesOn.chat])
    expect(await offered()).toEqual([])
    await atRest(goesOn.chat)
    expect(await saved(c)).toEqual([])
    const over = [stopped, accepted, handedIn, failed].map(({ chat }) => chat)
    expect(await Promise.all(over.map((chat) => wasContinued(c, chat)))).toEqual([0, 0, 0, 0])
  })

  it('a task whose turn failed because of the cut can still be made up', { timeout: 60_000 }, async () => {
    const c = await open()
    const task = await c.handOut(null, 'nora', 'Posters', c.works('a.txt'))
    await c.commandsRun(1)
    await c.quit()
    c.orgStore.updateDelegation(task.delegationId, { status: 'failed', settledAt: Date.now() }, Date.now())
    await c.startAgain()
    expect(await offered()).toEqual([task.chat])
  })

  it('a stopped chat that an older version had continued is over all the same, and what a person asked in a task\'s chat is not', { timeout: 60_000 }, async () => {
    const c = await open()
    const stopped = await c.handOut(null, 'nora', 'Posters', c.works('a.txt'))
    const accepted = await c.handOut(null, 'ben', 'Print', 'print')
    await c.commandsRun(1)
    await c.settled(accepted.chat, 1)
    await c.ask(accepted.chat, c.works('mine.txt'))
    await c.commandsRun(2)
    await c.quit()
    const markers = await saved(c)
    const marker = markers.find(({ sessionId }) => sessionId === stopped.chat)!
    await c.startAgain()
    // As it was before: nobody asked whether the task goes on.
    await resume().continueAfterRestart([stopped.chat], 'owner')
    await atRest(stopped.chat)
    expect(await wasContinued(c, stopped.chat)).toBe(1)
    const before = Date.now()
    c.orgStore.updateDelegation(stopped.delegationId, { status: 'canceled', settledAt: marker.recordedAt + 1 }, before)
    c.orgStore.updateDelegation(accepted.delegationId, { status: 'accepted', settledAt: before }, before)
    const { snapshot } = await (await getStructuredAgentSessionHost()!.journalReads(stopped.chat)).operationWindow({ latestTurns: 1 })
    const turn = snapshot.items.flatMap(({ body }) => (body.kind === 'turn' ? [body.turnId] : [])).at(-1)!
    expect(await readCutWorkState(c.runtime, { sessionId: stopped.chat, work: { kind: 'turn', id: turn }, recordedAt: before })).toBe('stopped')
    expect(await offered()).toEqual([accepted.chat])
  })

  it('takes away the work of a stopped workflow run and what waits in the queue of a stopped chat', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'Posters', c.works('top.txt'))
    const { run, stepChat } = await startWorkflow(c, undefined, 'step.txt')
    await c.commandsRun(2)
    const [mine, notice] = [mintAgentSessionOperationId(Date.now()), mintAgentSessionOperationId(Date.now())]
    const chats = runtimeBotChats(c.runtime)
    await chats.sendToSession('nora', top.chat, 'and the colours', { messageId: mine })
    await chats.sendToSession('nora', top.chat, 'Ben is done', { messageId: notice, memorySource: DELEGATION_UPDATE_SOURCE })
    const queued = async () => (await readTurnsOfMessages(getStructuredAgentSessionHost()!, top.chat, [mine, notice])).queued
    expect(await queued()).toEqual([mine, notice])
    await restart(c)
    expect(await offered()).toEqual([top.chat, stepChat].sort())
    await c.pipelines.engine.cancelRun(run.runId, 'Enough.')
    await c.stop(top.delegationId)
    expect(await offered()).toEqual([])
    // What the owner typed is kept and waits; what Pelago had to tell belonged to the work.
    expect(await queued()).toEqual([mine])
    // Started again, the app still lets no colleague's mail start anything in either.
    clearStoppedTaskChatsForTests()
    await c.startApp().supervisor.finishMatterStops()
    expect([top.chat, stepChat].map((chat) => botMailOwner(c.runtime).mailHeld(chat))).toEqual([true, true])
    expect(c.running(top.chat)).toBe(false)
    await c.commandsRun(0)
  })

  it('refuses to go on by the button in a stopped chat, and does so in a chat that goes on', { timeout: 60_000 }, async () => {
    const c = await open()
    const stopped = await c.handOut(null, 'nora', 'Posters', c.works('a.txt'))
    const goesOn = await c.handOut(null, 'kim', 'Flyers', c.works('b.txt'))
    await c.commandsRun(2)
    await restart(c)
    await c.stop(stopped.delegationId)
    const press = async (chat: string) => {
      const { journal } = await getStructuredAgentSessionHost()!.conversation(chat)
      const cut = await journal.reads.orcaStopCut()
      const { snapshot } = await journal.reads.operationWindow({ latestTurns: 1 })
      // Where the owner hears that the matter was stopped, the button is not even shown.
      expect(wasMatterStoppedAfterCut(snapshot.items, cut!)).toBe(chat === stopped.chat)
      return resume().continueInterrupted(chat, cut!.turnItemId)
    }
    expect(await press(stopped.chat)).toMatchObject({ outcome: 'refused' })
    expect(await press(goesOn.chat)).toMatchObject({ outcome: 'pending' })
    await eventually(async () => expect(await wasContinued(c, goesOn.chat)).toBe(1))
    expect(await wasContinued(c, stopped.chat)).toBe(0)
  })

  it('the notice after an update names and starts only what goes on', { timeout: 60_000 }, async () => {
    const c = await open('pelago-direct')
    const stopped = await c.handOut(null, 'nora', 'Posters', c.works('a.txt'))
    const goesOn = await c.handOut(null, 'kim', 'Flyers', c.works('b.txt'))
    const { run } = await startWorkflow(c, undefined, 'step.txt')
    await c.commandsRun(3)
    const at = Date.now()
    await c.quit()
    const cuts = await saved(c)
    await persistUpdateQuitRecoverySnapshot({
      schemaVersion: 1, interruptedByUpdate: true, interruptedAt: at,
      directSessions: [stopped, goesOn].map(({ chat }) => ({
        sessionId: chat, turnId: cuts.find(({ sessionId }) => sessionId === chat)!.work.id, workspaceId: null, title: null,
        promptPreview: null, botId: null, startedAt: at, interruptedAt: at, interruptedByUpdate: true
      })),
      pipelineRuns: [{
        runId: run.runId, pipelineId: 'flyers', pipelineName: 'Flyers', worktreeId: null, startedAt: at, interruptedAt: at, interruptedByUpdate: true
      }]
    })
    await c.startAgain()
    await c.stop(stopped.delegationId)
    await c.pipelines.engine.cancelRun(run.runId, 'Enough.')
    const call = async (name: string) => {
      const method = STRUCTURED_AGENT_SESSION_UPDATE_RECOVERY_METHODS.find((entry) => entry.name === name)!
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each method is called with what its own contract takes.
      return (method.handler as (params: object, ctx: object) => Promise<unknown>)({}, { runtime: c.runtime })
    }
    expect(await call('agentSession.updateRecoverySnapshot')).toMatchObject({
      snapshot: { directSessions: [{ sessionId: goesOn.chat }], pipelineRuns: [] }
    })
    expect(await call('agentSession.updateRecoveryResume')).toMatchObject({
      directResults: [{ sessionId: goesOn.chat, resumed: true }], pipelineResults: [], snapshot: null
    })
    expect(await wasContinued(c, stopped.chat)).toBe(0)
  })

  it('ends an engine that outlived the app only when its work was stopped meanwhile', { timeout: 60_000 }, async () => {
    const c = await open()
    const stopped = await c.handOut(null, 'nora', 'Posters', c.works('a.txt'))
    const goesOn = await c.handOut(null, 'kim', 'Flyers', c.works('b.txt'))
    await c.commandsRun(2)
    c.orgStore.updateDelegation(stopped.delegationId, { status: 'canceled', settledAt: Date.now() }, Date.now())
    await Promise.all([stopped.chat, goesOn.chat].map((chat) => endStoppedWorkOfKeptEngine(c.runtime, chat)))
    await c.commandsRun(1)
    expect([stopped.chat, goesOn.chat].map(c.running)).toEqual([false, true])
  })
})
