// Work goes on by itself when an account has no quota left: once, in the same chat, without doing anything twice.
import { afterEach, describe, expect, it } from 'vitest'
import { pelagoSystemNoteText } from '../../../shared/ztc-bots/pelago-system-note'
import { DELEGATION_UPDATE_SOURCE, pipelineStepSource } from '../../../shared/ztc-bots/pelago-work-notice'
import { createRuntimeAutomationOutcomeHooks } from '../../automations/bot-automation-outcome-flow'
import { runBotAutomationWatch } from '../../automations/bot-automation-run-watch'
import { watchBotTurnEnds, type BotTurnEnd } from '../bot-run-turn-watch'
import { tryExecuteDirectHttpPipelineStep } from '../pelago-pipelines/pelago-pipeline-direct-step'
import { keepModelOfSession, nextModelOfSession } from './pelago-quota-failover-state'
import {
  ENGINES,
  eventually,
  NEXT,
  openQuotaCompany,
  type QuotaCompany
} from './pelago-quota-company.test-fixture'

const DID = 'touch made.txt'
const HALF = `[[runs ${DID}]] Say what a coffee costs.`

let c: QuotaCompany | undefined
afterEach(async () => {
  await c?.close()
  c = undefined
})

async function runSchedule(company: QuotaCompany, text: string) {
  const { host, runtime, worker } = company
  const chat = await company.openChat()
  const automation = { id: 'a1', name: 'Morning', prompt: text, timezone: 'UTC' }
  const run = { id: 'run-1', automationId: 'a1', trigger: 'scheduled', status: 'dispatched' }
  const turns = watchBotTurnEnds(host)
  const sent = await company.send(chat, text, { memorySource: 'Automation Morning' })
  if (sent.outcome.kind === 'refused') {
    throw new Error('refused')
  }
  const ends: BotTurnEnd[] = []
  const { nextResultMessage, afterFailedTurn } = createRuntimeAutomationOutcomeHooks(runtime)
  await runBotAutomationWatch({
    turns,
    send: { sessionId: chat, clientMessageId: sent.outcome.clientMessageId, fingerprint: sent.fingerprint },
    automation: automation as never,
    run: run as never,
    bot: worker,
    now: Date.now(),
    outcomeHooks: { enabled: undefined as never, nextResultMessage, afterFailedTurn },
    sessions: { sendToSession: async () => { throw new Error('unused') }, release: async () => {} },
    watchFresh: async () => watchBotTurnEnds(host),
    gateOpen: () => true,
    releaseOwnChat: false,
    deliver: async (ended) => {
      ends.push(ended)
      return { status: 'completed', outputSnapshot: null }
    },
    withdrawnError: () => 'withdrawn'
  })
  return { chat, ends }
}

describe.each(ENGINES)('an account of %s without quota', (_name, agent) => {
  it('a task goes on in its chat with the next model, and is told what was done', async () => {
    c = await openQuotaCompany(agent)
    c.runOut()
    const task = await c.handOut(HALF)
    await eventually(() => expect(c!.task(task.delegationId).status).toBe('submitted'))

    expect(c.chatsOfTasks).toHaveLength(1)
    expect(c.askedFirst().filter((text) => text.includes('Say what a coffee costs'))).toHaveLength(1)
    const next = c.askedNext()
    expect(next).toHaveLength(1)
    expect(next[0]).toContain('Say what a coffee costs')
    expect(next[0]).toMatch(/Already done, never do it again:\n- .*touch made\.txt/)
    const record = c.task(task.delegationId)
    expect(record.summary).toContain(`done by ${NEXT.modelId}`)
    expect(record.routing).toMatchObject({
      // Codex keeps its program and takes the model of the service.
      agent: agent === 'codex' ? 'codex' : 'pelago-direct',
      model: NEXT.modelId,
      routingSource: 'failover'
    })
    expect((await c.notices(task.assigneeSessionId!)).join()).toContain('carries on with the work')
  })

  it('a schedule is one run that ends with the answer of the next model', async () => {
    c = await openQuotaCompany(agent)
    c.runOut()
    const { ends } = await runSchedule(c, 'Say what is due today.')
    expect(ends).toMatchObject([{ outcome: 'success', message: `done by ${NEXT.modelId}` }])
    expect(c.askedNext()).toHaveLength(1)
    expect(c.askedNext()[0]).not.toContain('Already done')
  })

  it('a workflow step ends with the answer of the next model', async () => {
    c = await openQuotaCompany(agent)
    c.runOut()
    const chat = await c.openChat()
    c.pipelines.engine.registerStepSession('run', chat, 'kim')
    void c.send(chat, 'Draw the flyer.', { memorySource: pipelineStepSource('Flyers') })
    const step = await c.pipelines.engine.waitForSessionTurn('run', 'kim', chat, 60_000, new AbortController().signal)
    expect(step).toMatchObject({ ok: true, text: `done by ${NEXT.modelId}` })
    expect(nextModelOfSession(chat)).toBe(`${NEXT.providerId}@${NEXT.modelId}`)
  })

  it("the owner's message goes again only while nothing was carried out of it", async () => {
    c = await openQuotaCompany(agent)
    c.runOut()
    const looks = await c.openChat()
    await c.send(looks, '[[runs ls]] What is in the folder?')
    await eventually(async () => expect((await c!.texts(looks)).at(-1)).toBe(`done by ${NEXT.modelId}`))
    expect(c.askedNext()).toHaveLength(1)
    expect(c.askedNext()[0]).toMatch(/\[\[runs ls\]\] What is in the folder\?$/)

    const changes = await c.openChat()
    await c.send(changes, HALF)
    await eventually(async () => expect((await c!.notices(changes)).join()).toContain('Part of your last message is done'))
    await c.atRest(changes)
    expect(c.askedNext()).toHaveLength(1)
  })

  it('without another allowed model it ends with plain words, and nothing is tried twice', async () => {
    c = await openQuotaCompany(agent, { hasNext: false })
    c.runOut()
    const task = await c.handOut(HALF)
    await eventually(() => expect(c!.task(task.delegationId).status).toBe('failed'))
    const said = pelagoSystemNoteText(c.task(task.delegationId).lastError!, 'zh')
    expect(said).toMatch(/的额度已用完.*没有其他可用的模型，可在模型路由中心添加。$/)
    expect(said).not.toMatch(/limit|quota/i)
    if (agent === 'antigravity') {
      expect(said).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2} 恢复/)
    }
    await c.atRest(task.assigneeSessionId!)
    expect(c.chatsOfTasks).toHaveLength(1)
    expect(await c.notices(task.assigneeSessionId!)).toHaveLength(1)
  })

  it('keeps the model the owner fixed for the employee or named on the step', async () => {
    c = await openQuotaCompany(agent, { policy: { routingMode: 'fixed' } })
    c.runOut()
    const { ends } = await runSchedule(c, 'Say what is due today.')
    const [end] = ends
    const why = end && 'error' in end ? pelagoSystemNoteText(end.error ?? '', 'zh') : ''
    expect(why).toContain('按设置不更换模型')
    expect(c.askedNext()).toEqual([])

    c.worker.modelPolicy = { allowedAgents: ['pelago-direct', agent] }
    const chat = await c.openChat()
    keepModelOfSession(chat)
    c.pipelines.engine.registerStepSession('run', chat, 'kim')
    void c.send(chat, 'Draw the flyer.', { memorySource: pipelineStepSource('Flyers') })
    const step = await c.pipelines.engine.waitForSessionTurn('run', 'kim', chat, 60_000, new AbortController().signal)
    expect(step.ok).toBe(false)
    expect(pelagoSystemNoteText(step.error ?? '', 'zh')).toContain('这个工作流步骤指定了模型')
    expect(c.askedNext()).toEqual([])
  })
})

describe('work that is not wanted any more', () => {
  it('does not go on with a task that is already handed in', async () => {
    c = await openQuotaCompany('antigravity')
    const task = await c.handOut('Say what a coffee costs.')
    await eventually(() => expect(c!.task(task.delegationId).status).toBe('submitted'))
    const chat = task.assigneeSessionId!
    c.runOut()
    await c.send(chat, `Once more: ${task.delegationId}`, { memorySource: DELEGATION_UPDATE_SOURCE })
    await eventually(async () => expect(await c!.notices(chat)).toHaveLength(1))
    await c.atRest(chat)
    expect(c.askedNext()).toEqual([])
  })

  it('a step that is one plain call is made again on the next service, unless the owner named its model', async () => {
    c = await openQuotaCompany('pelago-direct')
    c.runOut()
    const { runtime, worker } = c
    const step = (effectiveModelSpec?: string) =>
      tryExecuteDirectHttpPipelineStep({
        runtime,
        bot: worker,
        run: { runId: 'r', pipelineName: 'Flyers', actsForOwner: true, triggerKind: 'manual', provenance: 'owner', input: {}, cursor: {} } as never,
        node: { kind: 'agent_step', id: 'draw', title: 'Draw', promptTemplate: 'Draw', botTarget: 'kim' } as never,
        stepExecId: 'x',
        prompt: 'Draw the flyer.',
        policyCeiling: 'frontier',
        timeoutMs: 60_000,
        vaultSecrets: [],
        signal: new AbortController().signal,
        parseOutput: (text) => ({ text }),
        ...(effectiveModelSpec ? { effectiveModelSpec } : {})
      })
    expect(await step()).toMatchObject({
      modelUsed: `${NEXT.providerId}@${NEXT.modelId}`,
      output: { text: `done by ${NEXT.modelId}` }
    })
    const named = await step('first-service@model-one').catch((error: unknown) => error)
    expect(pelagoSystemNoteText(named instanceof Error ? named.message : '', 'zh')).toContain('这个工作流步骤指定了模型')
  })

  it('ends with plain words when the next account is empty as well', async () => {
    c = await openQuotaCompany('codex')
    c.runOut()
    c.nextRunsOutToo()
    const task = await c.handOut(HALF)
    await eventually(() => expect(c!.task(task.delegationId).status).toBe('failed'))
    expect(c.askedNext()).toHaveLength(1)
    expect(pelagoSystemNoteText(c.task(task.delegationId).lastError!, 'zh')).toContain('没有其他可用的模型')
  })
})
