// A scheduled run and a workflow step whose answer does not fit: real chat record and files, the real end-of-run flow and
// the real waiters of a workflow. Only the sending of a message is played.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { readAutomationResultNote } from '../../../shared/bots/bot-automation-result-note'
import { PelagoWorkflowRunReportSchema, workflowReportRowText } from '../../../shared/ztc-bots/pelago-workflow-notice-rows'
import { mergeAutomationRunOutcomeFields } from '../../persistence/scheduling-automations/automation-run-outcome-fields'
import { settleBotAutomationOutcome } from '../../automations/bot-automation-outcome-flow'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botHomeFolder } from '../bot-home'
import type { BotTurnEnd } from '../bot-run-turn-watch'
import { makeTeamBot } from '../pelago-org/pelago-teamwork-whole-job.test-fixture'
import { checkedWorkRecord } from '../pelago-pipelines/pelago-pipeline-checked-work'
import { workflowRunReport } from '../pelago-pipelines/pelago-workflow-run-reporter'
import { PipelineSessionWaiterRegistry } from '../pelago-pipelines/pelago-pipeline-session-waiters'
import { openChatRecords, type ChatRecords } from './claims-chat-record.test-fixture'
import { compareRunWithRecord } from './claims-run'
import { settleStepClaims } from './claims-step'

const sent = vi.hoisted(() => ({ prompts: [] as string[], answer: (): void => undefined }))
vi.mock('../bot-chat-session', async (original) => ({
  ...(await original<object>()),
  runtimeBotChats: () => ({
    sendToSession: async (_bot: string, _session: string, prompt: string) => {
      sent.prompts.push(prompt)
      sent.answer()
      return { outcome: { kind: 'queued' } }
    }
  })
}))

const CHAT = 'chat-run'
const MADE_UP = '日报做好了，已保存为「咖啡日报.docx」。'
const bot = makeTeamBot('ada', 'Ada', undefined, { agent: 'codex' })
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these members are read.
const runtime = { bots: { list: () => [bot] }, pelagoOrg: { listDepartments: async () => [] } } as unknown as OrcaRuntimeService
let userData = ''
let records: ChatRecords

beforeEach(async () => {
  userData = mkdtempSync(join(tmpdir(), 'pelago-claims-run-'))
  setAppEnvironment({
    getPath: (name) => (name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  mkdirSync(botHomeFolder(bot), { recursive: true })
  records = await openChatRecords()
  sent.prompts = []
})
afterEach(async () => {
  await records.close()
  rmSync(botHomeFolder(bot), { recursive: true, force: true })
  rmSync(userData, { recursive: true, force: true })
})

describe('a scheduled run', () => {
  async function settle(second: BotTurnEnd, gateOpen = true) {
    const asked: string[] = []
    const startedAt = Date.now()
    await records.write(CHAT, [{ says: MADE_UP }], startedAt)
    const delivered: { message: string; claimsMark: unknown }[] = []
    const run = { id: 'run-1', automationId: 'auto-1', createdAt: startedAt } as AutomationRun
    const completion = await settleBotAutomationOutcome({
      hooks: { enabled: true, compareRun: compareRunWithRecord(runtime) },
      automation: { id: 'auto-1', name: '日报', prompt: '把今天的订单做成 Word，保存为 咖啡日报.docx。' } as Automation,
      run,
      bot,
      sessionId: CHAT,
      startedAt,
      ended: { outcome: 'success', message: MADE_UP },
      sessions: {
        sendToSession: async (_bot, sessionId, text) => {
          asked.push(text)
          return { sessionId, clientMessageId: 'm', fingerprint: 'f' }
        }
      },
      watchFresh: async () => ({ next: async () => second, dispose: () => undefined }),
      gateOpen: () => gateOpen,
      deliver: async (ended, meta) => {
        delivered.push({ message: 'message' in ended ? ended.message : '', claimsMark: meta.claimsMark })
        return { status: 'completed', outputSnapshot: null }
      }
    })
    return { asked: asked.filter((text) => text.includes('咖啡日报.docx')), delivered, completion, run }
  }

  it('is asked once and then marked, and the mark stays with the run', async () => {
    const { asked, delivered, completion, run } = await settle({ outcome: 'success', message: MADE_UP })
    expect(asked).toHaveLength(1)
    const claimsMark = { missing: ['咖啡日报.docx'], untouched: [], work: 'none', toolsNotUsed: [] }
    expect(delivered).toEqual([{ message: MADE_UP, claimsMark }])
    const kept = mergeAutomationRunOutcomeFields(run, { runId: run.id, ...completion })
    expect(kept.claimsMark).toEqual(claimsMark)
    // What is written later, such as the cost, leaves it.
    expect(mergeAutomationRunOutcomeFields({ ...run, ...kept }, { runId: run.id, status: 'completed' }).claimsMark).toEqual(claimsMark)
  })

  it('brings the second answer without a mark when it is honest', async () => {
    const honest = '日报还没有做：我没有读到今天的订单。'
    const { delivered } = await settle({ outcome: 'success', message: honest })
    expect(delivered).toEqual([{ message: honest, claimsMark: undefined }])
  })

  it('keeps the first answer when the second turn fails, and asks nothing of a stopped run', async () => {
    const failed = await settle({ outcome: 'failure', message: '' })
    expect(failed.delivered).toMatchObject([{ message: MADE_UP, claimsMark: { missing: ['咖啡日报.docx'] } }])
    const stopped = await settle({ outcome: 'success', message: 'x' }, false)
    expect(stopped.asked).toHaveLength(0)
    expect(stopped.delivered).toMatchObject([{ message: MADE_UP }])
  })

  it('leaves a run alone that writes a text every day', async () => {
    await records.write(CHAT, [{ says: MADE_UP }])
    const order = '每天早上写一段昨天的总结发给我。'
    expect(await compareRunWithRecord(runtime)({ bot, sessionId: CHAT, order, report: MADE_UP, since: 0 })).toBeNull()
  })

  it('counts only the work of this run in a chat that did other work before', async () => {
    await records.write(CHAT, [{ calls: 'shell', input: { command: 'python a.py' }, answer: 'ok' }], Date.now() - 60_000)
    const compare = compareRunWithRecord(runtime)
    const given = { bot, sessionId: CHAT, order: '运行测试脚本。', report: '已运行测试脚本，全部通过。' }
    expect((await compare({ ...given, since: Date.now() - 1_000 }))?.mark?.work).toBe('none')
    expect(await compare({ ...given, since: Date.now() - 120_000 })).toBeNull()
  })
})

describe('a workflow step', () => {
  async function settle(answers: () => void, waiters: PipelineSessionWaiterRegistry) {
    const signal = new AbortController().signal
    await records.write(CHAT, [{ says: MADE_UP }])
    const first = waiters.waitForTurn('run', bot.id, CHAT, 600_000, signal)
    waiters.settle({ sessionId: CHAT, turnId: 't1', ok: true, text: MADE_UP })
    sent.answer = answers
    return settleStepClaims({
      runtime,
      bot,
      sessionId: CHAT,
      order: '把今天的订单做成 Word，保存为 咖啡日报.docx。',
      source: 'SOP Pipeline "日报"',
      since: Date.now() - 1_000,
      timeoutMs: 600_000,
      settled: await first,
      signal,
      expectTurn: () => waiters.registerSession('run', CHAT, bot.id),
      nextTurn: (timeoutMs) => waiters.waitForTurn('run', bot.id, CHAT, timeoutMs, signal),
      stop: () => undefined
    })
  }

  it('takes the next answer, not the end of the first turn told twice', async () => {
    const waiters = new PipelineSessionWaiterRegistry()
    const { settled, mark } = await settle(() => {
      waiters.settle({ sessionId: CHAT, turnId: 't1', ok: true, text: MADE_UP })
      writeFileSync(join(botHomeFolder(bot), '咖啡日报.docx'), 'x')
      waiters.settle({ sessionId: CHAT, turnId: 't2', ok: true, text: '现在真的做好了：咖啡日报.docx 已保存。' })
    }, waiters)
    expect(sent.prompts).toHaveLength(1)
    expect(settled.text).toContain('现在真的做好了')
    expect(mark).toBeNull()
  })

  it('goes on with a mark that whoever checks the step reads too', async () => {
    const waiters = new PipelineSessionWaiterRegistry()
    const { settled, mark } = await settle(
      () => waiters.settle({ sessionId: CHAT, turnId: 't2', ok: false, text: '', error: 'x' }),
      waiters
    )
    expect(settled.text).toBe(MADE_UP)
    expect(mark).toMatchObject({ missing: ['咖啡日报.docx'] })
    const told = checkedWorkRecord('n1', [{ nodeId: 'n1', iteration: 1, toolUses: [], output: { summary: MADE_UP, claimsMark: mark } } as never])
    expect(told).toContain('The report names 咖啡日报.docx; it does not exist.')
    const run = { runId: 'r', pipelineId: 'p', pipelineName: '日报', status: 'completed', cursor: {}, settledAt: 1 }
    const step = { nodeId: 'n1', nodeKind: 'agent_step', status: 'completed', toolUses: [] }
    const report = await workflowRunReport(run as never, [
      { ...step, output: { summary: 'x', claimsMark: { ...mark, missing: ['old.txt'] } } },
      { ...step, output: { summary: MADE_UP, claimsMark: mark } }
    ] as never)
    // Word for word as the chat keeps it.
    expect(PelagoWorkflowRunReportSchema.parse(JSON.parse(JSON.stringify(report))).claimsMark).toEqual(mark)
    expect(workflowReportRowText(report!, 'zh')).toContain('没有找到它说的文件：咖啡日报.docx')
  })
})

it('a note in the chat keeps the mark and drops anything else in its place', () => {
  const note = {
    automationId: 'a', automationName: 'x', botName: 'Ada', runId: 'r', trigger: 'schedule', outcome: 'finished', result: 'x', at: 1
  }
  const claimsMark = { missing: ['a.txt'], untouched: [], work: null, toolsNotUsed: [] }
  expect(readAutomationResultNote({ ...note, claimsMark })?.claimsMark).toEqual(claimsMark)
  expect(readAutomationResultNote({ ...note, claimsMark: 'yes' })?.claimsMark).toBeUndefined()
})
