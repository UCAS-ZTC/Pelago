// What belongs to a matter besides its tasks, parts that are open when a task is accepted or handed in, and steps of a
// stop that fail. On the real stores, mail and workflow engine.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openPartsOf } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { StandInAgent } from '../bot-finished-job-chats.test-fixture'
import type { StepDriverOutcome } from '../pelago-pipelines/pelago-pipeline-step-driver'
import { botMailOwner } from '../bot-group-runtime'
import { buildPelagoSuperiorWakePrompt } from './pelago-delegation-prompts'
import { ENGINES, eventually, openMatterCompany, type MatterCompany } from './pelago-matter-stop.test-fixture'
import { DelegationOpenPartsError } from './pelago-matter-open-parts'

let company: MatterCompany | undefined
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})
const open = async (agent: StandInAgent = 'codex'): Promise<MatterCompany> => (company = await openMatterCompany(agent))

/** One step by Kim, whose command writes a file; the run is started from `chat`. */
async function startWorkflow(c: MatterCompany, chat: string | undefined, file: string) {
  const now = Date.now()
  c.pipelineStore.upsertDefinition({
    pipelineId: 'flyers', name: 'Flyers', description: '', version: 1, enabled: true, ownerBotId: null, schedule: null,
    defaultState: {}, maxTotalSteps: 10, maxTotalCostUsd: null, maxDurationMs: 3_600_000, maxConcurrentRuns: 3, cooldownMs: 0,
    requiresWorkspace: false, defaultWorktreeId: null, createdAt: now, updatedAt: now,
    rootNode: { kind: 'agent_step', id: 'draw', title: 'Draw', botTarget: 'kim', promptTemplate: 'Draw' }
  } as never)
  const started = Promise.withResolvers<string>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only how a step's chat is opened is replaced.
  const { deps } = c.pipelines.engine as unknown as { deps: { executeAgentStep: (...args: never[]) => Promise<StepDriverOutcome> } }
  deps.executeAgentStep = async (ctx: { signal: AbortSignal }, _node: unknown, stepExecId: string) => {
    const session = await c.openChat(c.bot('kim'))
    await c.pipelines.store().updateStepExecutionStatus(stepExecId, ['submitted', 'working'], { sessionId: session, botId: 'kim' })
    await c.say(c.bot('kim'), session, c.works(file))
    started.resolve(session)
    return new Promise((_, reject) =>
      ctx.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    )
  }
  const run = await c.pipelines.engine.startRun({
    pipelineId: 'flyers', triggerKind: 'bot', provenance: 'owner', actsForOwner: true, initiatedByBotId: 'nora',
    ...(chat ? { originSessionId: chat } : {})
  })
  const endedFirst = c.pipelines.engine.waitForRun(run.runId).then((ended) => {
    throw new Error(`The run ended before its step began: ${ended?.status} ${ended?.errorMessage}`)
  })
  return { run, stepChat: await Promise.race([started.promise, endedFirst]) }
}

function askColleague(c: MatterCompany, fromChat: string, toChat: string, id: string): void {
  const request = { rootKey: id, fromBotId: 'nora', toBotId: 'agy', purpose: 'question' as const, depth: 1, record: '{}', messageId: id }
  c.mail.reserveBotRequest(request)
  c.mail.admitReservedBotRequest({
    id, from: `orca_session_id:${fromChat}`, to: `orca_session_id:${toChat}`, subject: 'Which date?', body: 'Which date?'
  })
}

describe.skipIf(process.platform === 'win32')('what belongs to a stopped matter', () => {
  it.each(ENGINES)('on %s: its workflow run, requests and reminders end, those of others stay', { timeout: 60_000 }, async (_name, agent) => {
    const c = await open(agent)
    const control = await c.startControl()
    const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
    const { run, stepChat } = await startWorkflow(c, top.chat, 'step.txt')
    // The step's employee handed something on as well.
    const part = await c.handOut('ben', 'kim', 'Colours', c.works('part.txt'), stepChat)
    await c.commandsRun(4)
    const colleague = await c.openChat(c.bot('agy'))
    askColleague(c, top.chat, colleague, 'msg-mine')
    askColleague(c, control, colleague, 'msg-other')
    c.reminders.push(
      { id: 'once', name: 'Ask Ben', enabled: true, once: {}, bot: { botId: 'nora', chat: { sessionId: top.chat } } },
      { id: 'daily', name: 'Look at it', enabled: true, bot: { botId: 'nora', chat: { sessionId: top.chat } } },
      { id: 'other', name: 'Backup', enabled: true, bot: { botId: 'dex', chat: { sessionId: control } } }
    )
    const preview = await c.org.supervisor.previewStop(top.delegationId)
    expect(preview.below.map(({ kind, title }) => `${kind} ${title}`)).toEqual([
      'workflow Flyers', 'request Which date?', 'reminder Ask Ben', 'reminder Look at it'
    ])
    expect(c.pipelineStore.getRun(run.runId)?.status).toBe('working')

    const stop = await c.stop(top.delegationId)
    expect(stop.stillRunning).toEqual([])
    expect(c.pipelineStore.getRun(run.runId)?.status).toBe('canceled')
    expect(c.status(part.delegationId)).toBe('canceled')
    expect(c.mail.getBotRequestOutcome('msg-mine')).toBe('dropped')
    expect(c.mail.getMessageById('msg-mine')?.read).toBe(1)
    expect(c.mail.getBotRequestOutcome('msg-other')).toBe(null)
    expect(c.reminders.map(({ id, enabled }) => `${id} ${enabled}`)).toEqual(['daily false', 'other true'])
    await c.commandsRun(1)
    await c.letCommandsWrite()
    expect(['top.txt', 'step.txt', 'part.txt'].filter(c.isThere)).toEqual([])

    // The colleague answers all the same: the mail waits unread and starts nothing in the closed chat.
    const owner = botMailOwner(c.runtime)
    expect(owner.mailHeld(top.chat)).toBe(true)
    expect(owner.mailHeld(control)).toBe(false)
    await expect(startWorkflow(c, top.chat, 'again.txt')).rejects.toThrow(/was stopped/)
  })

  it('ends with a stopped workflow run what its steps handed on', { timeout: 60_000 }, async () => {
    const c = await open()
    const control = await c.startControl()
    const { run, stepChat } = await startWorkflow(c, undefined, 'step.txt')
    const part = await c.handOut('ben', 'kim', 'Colours', c.works('part.txt'), stepChat)
    await c.commandsRun(3)
    await c.pipelines.engine.cancelRun(run.runId, 'Enough.')
    expect(c.status(part.delegationId)).toBe('canceled')
    await c.commandsRun(1)
    await c.letCommandsWrite()
    expect(['step.txt', 'part.txt'].filter(c.isThere)).toEqual([])
    expect(c.running(control)).toBe(true)
  })

  it('goes on when one step fails, says by name what still runs, and ends it the next time', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), top.chat)
    const low = await c.handOut('ben', 'kim', 'Print', c.works('low.txt'), mid.chat)
    await c.commandsRun(3)
    const update = c.orgRemote.updateDelegation
    c.orgRemote.updateDelegation = async (id, ...rest) => {
      if (id === mid.delegationId) {
        throw new Error('database is locked')
      }
      return update(id, ...rest)
    }
    const stop = await c.stop(top.delegationId)
    expect(stop.stillRunning.map(({ title, who }) => `${title} ${who}`)).toEqual(['Posters Ben'])
    expect([top, low].map((task) => c.status(task.delegationId))).toEqual(['canceled', 'canceled'])
    // Its record could not be changed, its work ended all the same.
    await c.commandsRun(0)
    expect(c.orgStore.listUnfinishedMatterStops().map((task) => task.delegationId)).toEqual([top.delegationId])

    c.orgRemote.updateDelegation = update
    expect((await c.stop(top.delegationId)).stillRunning).toEqual([])
    expect(c.status(mid.delegationId)).toBe('canceled')
    await c.commandsRun(0)
    expect(c.orgStore.listUnfinishedMatterStops()).toEqual([])
  })

  it('a part an employee handed on ends with what is below it; the task above goes on', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), top.chat)
    const low = await c.handOut('ben', 'kim', 'Print', c.works('low.txt'), mid.chat)
    await c.commandsRun(3)
    await expect(c.stop(top.delegationId, 'kim')).rejects.toThrow()
    await c.stop(mid.delegationId, 'nora')
    await c.commandsRun(1)
    expect([top, mid, low].map((task) => c.status(task.delegationId))).toEqual(['in_progress', 'canceled', 'canceled'])
    expect(c.running(top.chat)).toBe(true)
    // Each who worked on it is told once, in the own chat, and nobody is woken for it.
    for (const { chat } of [mid, low]) {
      const page = await c.host.history({ sessionId: chat, direction: 'tail' })
      const notes = (page.ok ? page.page.items : []).filter(({ body }) => body.kind === 'status' && body.text.includes('Nora stopped'))
      expect(notes).toHaveLength(1)
    }
  })
})

describe.skipIf(process.platform === 'win32')('parts that are still open', () => {
  async function handedInEarly(c: MatterCompany) {
    const top = await c.handOut(null, 'nora', 'Shop opening', c.works('top.txt'))
    const mid = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), top.chat)
    await c.working(mid.chat)
    await c.org.supervisor.report({
      callerBot: c.bot('nora'), callerSessionId: top.chat, delegationId: top.delegationId, summary: 'The shop is ready.'
    })
    return { top, mid }
  }

  it('are told with a report, and the number follows', { timeout: 60_000 }, async () => {
    const c = await open()
    const { top, mid } = await handedInEarly(c)
    const report = c.orgStore.getDelegation(top.delegationId)!
    expect(report).toMatchObject({ status: 'submitted', summary: 'The shop is ready.' })
    expect(openPartsOf(report.resultJson)).toMatchObject([{ title: 'Posters', who: 'Ben' }])
    expect(buildPelagoSuperiorWakePrompt(report, 'Nora', 'reported', 'x')).toContain('1 part is still open: "Posters" (Ben')
    await c.org.supervisor.report({
      callerBot: c.bot('ben'), callerSessionId: mid.chat, delegationId: mid.delegationId, summary: 'Printed.'
    })
    expect(openPartsOf(c.orgStore.getDelegation(top.delegationId)!.resultJson)).toEqual([])
  })

  it('are named when somebody accepts, who then says what becomes of them', { timeout: 60_000 }, async () => {
    const c = await open()
    const { top, mid } = await handedInEarly(c)
    const accept = (openParts?: 'stop' | 'keep') =>
      c.org.supervisor.actOnDelegation({ callerBot: null, delegationId: top.delegationId, action: 'accept', openParts })
    const refusal = await accept().then(() => null, (error: unknown) => error)
    expect(refusal).toBeInstanceOf(DelegationOpenPartsError)
    expect(String(refusal)).toMatch(/"Posters" \(Ben, D-\w+\).*--open-parts stop.*--open-parts keep/)
    expect([top, mid].map((task) => c.status(task.delegationId))).toEqual(['submitted', 'in_progress'])
    expect(c.running(mid.chat)).toBe(true)

    await accept('stop')
    expect([top, mid].map((task) => c.status(task.delegationId))).toEqual(['accepted', 'canceled'])
    expect(c.running(mid.chat)).toBe(false)
    expect(c.orgStore.getDelegation(top.delegationId)?.summary).toBe('The shop is ready.')
    expect(c.orgStore.listUnfinishedMatterStops()).toEqual([])
  })

  it('go on when that is the answer, and a batch asks for each of its tasks', { timeout: 60_000 }, async () => {
    const c = await open()
    const desk = await c.openChat(c.bot('chief'))
    const batch = { issuerBot: c.bot('chief'), issuerSessionId: desk, batchId: 'b-1', body: '[[works]]' }
    const first = await c.org.supervisor.dispatch({ ...batch, toBot: 'nora', title: 'With parts' })
    const second = await c.org.supervisor.dispatch({ ...batch, toBot: 'dex', title: 'Alone' })
    const part = await c.handOut('nora', 'ben', 'Posters', c.works('mid.txt'), first.assigneeSessionId!)
    for (const task of [first, second]) {
      await c.org.supervisor.report({
        callerBot: c.bot(task.assigneeBotId), callerSessionId: task.assigneeSessionId!, delegationId: task.delegationId, summary: 'Done.'
      })
    }
    const answer = await c.org.supervisor.acceptBatch({ callerBot: c.bot('chief'), batchId: 'b-1' })
    expect(answer.accepted.map(({ title }) => title)).toEqual(['Alone'])
    expect(answer.skipped).toMatchObject([{ delegationId: first.delegationId, reasonCode: 'open_parts' }])
    const kept = await c.org.supervisor.acceptBatch({ callerBot: c.bot('chief'), batchId: 'b-1', openParts: 'keep' })
    expect(kept.accepted.map(({ title }) => title)).toEqual(['With parts'])
    expect(c.status(part.delegationId)).toBe('in_progress')
    await eventually(() => expect(c.running(part.chat)).toBe(true))
  })
})
