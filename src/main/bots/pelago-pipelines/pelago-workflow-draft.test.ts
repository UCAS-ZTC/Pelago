// The request measured on 2026-12-29, from the employee's plan to the owner's yes, with the real builder, checks,
// store, engine and answer rules; only the model and the chat are stand-ins.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoPipelineAgentStepNode } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { readWorkflowDraftNotice } from '../../../shared/ztc-bots/pelago-workflow-notice-rows'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'

type RowEntry = { messageId: string; body: { text: string; presentation: string; providerFrame: never } }
const fake = vi.hoisted((): { rows: [string, unknown][]; answer: { text: string } | null } => ({
  rows: [],
  answer: null
}))
vi.mock('../../runtime/orca-chat-card', () => ({
  appendOrcaChatCard: async (sessionId: string, entry: unknown) => {
    fake.rows.push([sessionId, entry])
    return true
  }
}))
vi.mock('./pelago-workflow-owner-answer', async (original) => ({
  ...(await original<object>()),
  readOwnerAnswer: async () => fake.answer
}))
vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', async (original) => ({
  ...(await original<object>()),
  readZtcSharedDefaults: async () => ({ governancePolicy: 'balanced' })
}))
vi.mock('../pelago-model-routing/pelago-model-router-runtime', async (original) => ({
  ...(await original<object>()),
  resolveBotModelRouteRuntime: async () => ({ decision: { providerId: 'p', model: 'm' } })
}))

import { parseCreatePipelineArgs } from '../../pelago-direct/pelago-direct-collab-pipeline-create-args'
import { createCollabPipeline } from '../../pelago-direct/pelago-direct-collab-pipeline-create'
import { PelagoPipelineEngine } from './pelago-pipeline-engine'
import { inProcessPelagoPipelines } from './pelago-pipelines-ops'
import { PelagoPipelinesStore } from './pelago-pipelines-store'
import {
  confirmWorkflowDraft,
  discardWorkflowDraft,
  tryWorkflowDraft,
  type WorkflowDraftAnswerer
} from './pelago-workflow-draft-answer'
import { handInWorkflowDefinition } from './pelago-workflow-draft-save'

const bot = (id: string, name: string, role: 'chief' | 'member', over: Partial<Bot> = {}): Bot =>
  ({
    id,
    name,
    folder: id,
    agent: 'pelago-direct',
    paused: false,
    chatSessionId: `sess-${id}`,
    org: { role, ...(role === 'member' ? { managerBotId: 'chief' } : {}) },
    ...over
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fields the workflow code reads.
  }) as unknown as Bot
const CHIEF = bot('chief', '幕僚长', 'chief')
const REQUEST = {
  name: '咖啡行业早报',
  goal: '每个工作日早上 9 点，老板拿到一份 300 字以内的咖啡行业早报（Word）。',
  steps: [
    {
      employee: '小王',
      title: '查新闻写早报',
      task: '查昨天到今天的咖啡行业新闻，挑最重要的 3 条，写成早报，存成 Word 文件。',
      how: '每条一句话加链接，语气轻松。',
      tools: ['web', 'documents'],
      cautions: ['不能编造，只写网页上真有的内容'],
      review: { employee: '小李', criteria: '3 条新闻的链接都能打开；全文不超过 300 字。', max_rounds: 3 }
    }
  ],
  cautions: ['不用小红书和微博'],
  assumptions: ['文件放在共享交付文件夹'],
  schedule: '0 9 * * 1-5',
  timezone: 'Asia/Shanghai'
}
const OWNER: WorkflowDraftAnswerer = { kind: 'owner' }
const EMPLOYEE: WorkflowDraftAnswerer = { kind: 'employee', bot: CHIEF, sessionId: 'sess-chief' }

let dir: string
let store: PelagoPipelinesStore
let bots: Bot[]
let engine: PelagoPipelineEngine
let worked: { node: PelagoPipelineAgentStepNode; prompt: string }[]
let pauseAt: string | null
const audits = vi.fn(async (_entry: Record<string, unknown>) => undefined)
const notify = vi.fn()
const syncSchedule = vi.fn(async () => undefined)
let runtime: OrcaRuntimeService

function startEngine(): void {
  engine = new PelagoPipelineEngine({
    store: () => inProcessPelagoPipelines(() => store),
    executeAgentStep: async (ctx, node) => {
      worked.push({ node, prompt: node.promptTemplate })
      if (node.id === pauseAt) {
        await engine.pauseRun(ctx.run.runId)
      }
      return {
        executionMode: 'delegation',
        botId: node.botTarget,
        modelUsed: 'm',
        sessionId: null,
        delegationId: null,
        output: node.outputMode === 'json' ? { passed: true, feedback: 'ok' } : { summary: '早报' },
        artifactIds: [],
        verification: null,
        costUsd: 0
      }
    },
    evaluateGate: async () => ({ gateKind: 'json_path', passed: true, reason: 'ok', evaluatedAt: 1 }),
    applySinks: async () => [],
    emitEvent: async () => undefined,
    notifyChanged: () => undefined
  })
}

beforeEach(() => {
  fake.rows = []
  fake.answer = null
  worked = []
  pauseAt = null
  audits.mockClear()
  notify.mockClear()
  dir = mkdtempSync(join(tmpdir(), 'pelago-draft-'))
  store = PelagoPipelinesStore.open(join(dir, 'p.sqlite'))
  bots = [CHIEF, bot('wang', '小王', 'member'), bot('li', '小李', 'member')]
  startEngine()
  const remote = inProcessPelagoPipelines(() => store)
  runtime = {
    bots: { list: () => bots },
    store: { getSettings: () => ({ uiLanguage: 'zh' }) },
    listAutomationRuns: () => [],
    pelagoOrg: {
      listDepartments: async () => [],
      findActiveDelegationForSession: async () => null,
      recordAudit: audits
    },
    pelagoPipelines: {
      store: () => remote,
      listDefinitions: () => remote.listDefinitions(false),
      listDrafts: () => remote.listDrafts(),
      getDraft: (id: string) => remote.getDraft(id),
      getRun: (id: string) => remote.getRun(id),
      syncSchedule,
      get engine() {
        return engine
      }
    },
    notifyBotsChanged: notify
  } as unknown as OrcaRuntimeService
})
afterEach(() => {
  store.dispose()
  rmSync(dir, { recursive: true, force: true })
})

const handIn = async (plan: Record<string, unknown> = {}) => {
  await createCollabPipeline(runtime, CHIEF, 'sess-chief', parseCreatePipelineArgs({ ...REQUEST, ...plan }))
  return store.listDrafts()[0]!
}

describe('from a request to a plan', () => {
  it('keeps everything the owner said, switches nothing on, and shows the plan in the chat once per revision', async () => {
    const draft = await handIn()
    expect(draft).toMatchObject({ revision: 1, replacesVersion: null, createdByBotId: 'chief', sessionId: 'sess-chief' })
    expect(draft.plan).toEqual({
      goal: REQUEST.goal,
      steps: [
        {
          title: '查新闻写早报',
          employeeBotId: 'wang',
          employeeName: '小王',
          task: REQUEST.steps[0]!.task,
          how: '每条一句话加链接，语气轻松。',
          tools: ['web', 'documents'],
          ownTools: [],
          cautions: ['不能编造，只写网页上真有的内容'],
          review: {
            employeeBotId: 'li',
            employeeName: '小李',
            criteria: REQUEST.steps[0]!.review.criteria,
            maxRounds: 3,
            ifStillFailing: 'ask_owner'
          },
          askOwnerAfter: false
        }
      ],
      cautions: ['不用小红书和微博'],
      assumptions: ['文件放在共享交付文件夹'],
      questions: [],
      schedule: { cron: '0 9 * * 1-5', timezone: 'Asia/Shanghai' },
      showOnHome: true,
      reportInChat: true,
      maxTotalCostUsd: 2
    })
    expect(store.listDefinitions()).toEqual([])
    expect(store.listRuns()).toEqual([])
    expect(notify).toHaveBeenCalledWith({ kinds: ['pipelines'] })

    await handIn({ goal: '更短的早报' })
    const rows = fake.rows as [string, RowEntry][]
    expect(rows.map(([chat, row]) => [chat, row.messageId])).toEqual([
      ['sess-chief', `workflow-draft:${draft.pipelineId}:1`],
      ['sess-chief', `workflow-draft:${draft.pipelineId}:2`]
    ])
    expect(rows[1]![1].body.text).toContain('等你确认后才会启用')
    expect(readWorkflowDraftNotice(rows[1]![1].body.providerFrame)).toEqual({
      pipelineId: draft.pipelineId,
      revision: 2,
      name: '咖啡行业早报'
    })
  })

  it('puts goal, how, tools and cautions into the prompts, and runs the step with tools', async () => {
    const { definition } = await handIn()
    const loop = definition.rootNode.steps[0]!
    const [worker, checker] = loop.kind === 'loop' ? (loop.body as PelagoPipelineAgentStepNode[]) : []
    for (const said of ['整个流程要达到的目标', '做法：\n每条一句话', '上网搜索、读网页', 'Word', '- 不能编造', '- 不用小红书和微博', '完整路径']) {
      expect(worker!.promptTemplate).toContain(said)
    }
    expect(checker!.promptTemplate).toContain('- 不用小红书和微博')
    expect(worker!.executionMode).toBeUndefined()
    expect(definition.maxDurationMs).toBeNull()
  })

  it('makes a step without tools text only', async () => {
    const { definition } = await handIn({
      steps: [{ employee: '小王', task: '把上面的文字改得轻松一些', tools: ['none'] }],
      show_on_home: false
    })
    expect(definition.rootNode.steps[0]).toMatchObject({ executionMode: 'direct_http' })
  })

  it.each([
    ['a time in the name', { name: '每天的早报', goal: '早报', schedule: 'manual' }, /"每天".*"manual"/],
    ['a time in the goal', { goal: '早上 9 点有早报', schedule: 'manual' }, /早上 9 点/],
    ['a time in English', { name: 'Brief', goal: 'A brief every weekday', schedule: 'manual' }, /every weekday/],
    ['no word on when', { schedule: undefined }, /"schedule" is missing/],
    ['no word on what was decided for the owner', { assumptions: undefined }, /"assumptions" is missing/],
    ['a cron that is none', { schedule: 'at nine' }, /Invalid schedule/],
    ['no goal', { goal: undefined }, /"goal" must be/],
    ['a step without a task', { steps: [REQUEST.steps[0], { employee: '小王' }] }, /"steps\[1\]\.task" must be/],
    ['a tool nobody has', { steps: [{ ...REQUEST.steps[0], tools: ['telepathy'] }] }, /"steps\[0\]\.tools" has "telepathy"/],
    ['no tool and a tool', { steps: [{ ...REQUEST.steps[0], tools: ['none', 'web'] }] }, /"none" stands alone/]
  ])('refuses %s and says what to do', async (_name, plan, words) => {
    await expect(handIn(plan)).rejects.toThrow(words)
    expect(store.listDrafts()).toEqual([])
  })

  it('says at once that an employee cannot have a tool the step needs', async () => {
    bots[1] = bot('wang', '小王', 'member', { webAccessEnabled: false })
    await expect(handIn()).rejects.toThrow(/「小王」没有开启联网，做不了第 1 步/)
  })
})

describe('the plan waits for its owner', () => {
  it('becomes active on the owner\u2019s yes, with an audit entry, and the plan is gone', async () => {
    const draft = await handIn()
    const pipeline = await confirmWorkflowDraft(runtime, { pipelineId: draft.pipelineId, revision: 1, by: OWNER })
    expect(pipeline).toMatchObject({ version: 1, enabled: true, schedule: { enabled: true, cron: '0 9 * * 1-5' } })
    expect(store.getDraft(draft.pipelineId)).toBeNull()
    expect(syncSchedule).toHaveBeenCalled()
    expect(audits.mock.calls[0]![0]).toMatchObject({
      actorKind: 'owner',
      action: 'pipeline.upsert',
      targetId: draft.pipelineId,
      beforeJson: JSON.stringify({ pipeline: null })
    })
    await expect(
      confirmWorkflowDraft(runtime, { pipelineId: draft.pipelineId, revision: 1, by: OWNER })
    ).rejects.toThrow('[plan_gone]')
  })

  it('refuses a yes to an earlier revision, and never gives a revision number out twice', async () => {
    const draft = await handIn()
    await handIn({ goal: '更短的早报' })
    await expect(
      confirmWorkflowDraft(runtime, { pipelineId: draft.pipelineId, revision: 1, by: OWNER })
    ).rejects.toThrow('[plan_changed]')
    await discardWorkflowDraft(runtime, { pipelineId: draft.pipelineId, revision: 2, by: OWNER })
    expect(store.listDrafts()).toEqual([])
    const again = store.saveDraft({ ...draft, toolGrants: [] })
    expect(again.revision).toBe(3)
  })

  it('takes a yes from the employee only when the owner gave one', async () => {
    const { pipelineId } = await handIn()
    const confirm = (by: WorkflowDraftAnswerer) => confirmWorkflowDraft(runtime, { pipelineId, revision: 1, by })
    await expect(confirm(EMPLOYEE)).rejects.toThrow('[not_answered]')
    fake.answer = { text: '可以' }
    await expect(confirm({ ...EMPLOYEE, sessionId: 'another-chat' })).rejects.toThrow('[owner_only]')
    await expect(confirm({ kind: 'employee', bot: bots[1]!, sessionId: 'sess-chief' })).rejects.toThrow('[owner_only]')
    expect((await confirm(EMPLOYEE)).version).toBe(1)
    expect(audits.mock.calls[0]![0]).toMatchObject({ actorKind: 'bot', actorBotId: 'chief' })
  })

  it('wants a plain yes before an employee may switch on a plan that lets tools change things', async () => {
    const draft = await handIn()
    const grant = { nodeId: 'step-1', key: 'k', readOnly: false }
    const { revision, pipelineId } = store.saveDraft({ ...draft, toolGrants: [grant] })
    fake.answer = { text: '这要多少钱？' }
    await expect(confirmWorkflowDraft(runtime, { pipelineId, revision, by: EMPLOYEE })).rejects.toThrow('not a plain yes')
    fake.answer = { text: '可以，启用吧' }
    expect((await confirmWorkflowDraft(runtime, { pipelineId, revision, by: EMPLOYEE })).version).toBe(1)
    expect(store.getConfirmation(pipelineId)).toMatchObject({ version: 1, approval: { toolGrants: [grant] } })
  })

  it('keeps the words and the tools of unchanged steps when only the time changes', async () => {
    const draft = await handIn()
    const grant = { nodeId: 'step-1', key: 'k', readOnly: true }
    const { revision, pipelineId } = store.saveDraft({ ...draft, toolGrants: [grant] })
    const active = await confirmWorkflowDraft(runtime, { pipelineId, revision, by: OWNER })
    const next = await handInWorkflowDefinition(runtime, {
      definition: { ...active, version: 2, schedule: { enabled: true, cron: '0 8 * * *' } },
      existing: active,
      bot: CHIEF,
      sessionId: 'sess-chief'
    })
    expect(next.plan).toEqual({ ...draft.plan, schedule: { cron: '0 8 * * *', timezone: null } })
    expect(store.getDraftGrants(pipelineId)).toEqual([grant])
  })

  it('leaves commands, files and messages to the owner themselves', async () => {
    const { definition } = await handIn()
    const shell = {
      ...definition,
      pipelineId: 'pipe_shell',
      rootNode: {
        ...definition.rootNode,
        steps: [
          { id: 'g', kind: 'gate_step' as const, title: 'Tests', gate: { kind: 'shell' as const, command: 'npm test' }, onFail: 'fail' as const }
        ]
      }
    }
    const draft = await handInWorkflowDefinition(runtime, { definition: shell, existing: null, bot: CHIEF, sessionId: 'sess-chief' })
    expect(draft.plan.cautions).toEqual(['「Tests」会在这台电脑上运行命令：npm test'])
    fake.answer = { text: '可以' }
    const input = { pipelineId: 'pipe_shell', revision: 1 }
    await expect(confirmWorkflowDraft(runtime, { ...input, by: EMPLOYEE })).rejects.toThrow('[owner_only]')
    expect((await confirmWorkflowDraft(runtime, { ...input, by: OWNER })).version).toBe(1)
  })

  it('leaves the active version alone until the change is confirmed, and refuses when that one changed', async () => {
    const { pipelineId } = await handIn()
    const active = await confirmWorkflowDraft(runtime, { pipelineId, revision: 1, by: OWNER })
    const change = await handIn({ goal: '更短的早报', schedule: '0 8 * * 1-5' })
    expect(change).toMatchObject({ pipelineId, revision: 2, replacesVersion: 1 })
    expect(store.getDefinition(pipelineId)).toEqual(active)

    store.upsertDefinition({ ...active, description: 'edited by the owner' })
    await expect(confirmWorkflowDraft(runtime, { pipelineId, revision: 2, by: OWNER })).rejects.toThrow('[workflow_changed]')
    expect(store.getDefinition(pipelineId)?.description).toBe('edited by the owner')
  })

  it('goes with the workflow, with its employee, and is refused without a colleague it needs', async () => {
    const { pipelineId } = await handIn()
    await confirmWorkflowDraft(runtime, { pipelineId, revision: 1, by: OWNER })
    await handIn({ goal: '更短的早报' })
    store.deleteDefinition(pipelineId)
    expect(store.listDrafts()).toEqual([])

    const next = await handIn({ name: '第二个' })
    bots = bots.filter((entry) => entry.id !== 'li')
    await expect(
      confirmWorkflowDraft(runtime, { pipelineId: next.pipelineId, revision: next.revision, by: OWNER })
    ).rejects.toThrow('[employee_missing] "小李"')
    expect(store.endDraftsOfBot('chief')).toBe(1)
    expect(store.listDrafts()).toEqual([])
  })
})

describe('a trial', () => {
  it('runs the plan once and switches nothing on', async () => {
    const { pipelineId } = await handIn()
    const runId = await tryWorkflowDraft(runtime, { pipelineId, revision: 1, by: OWNER })
    const run = await engine.waitForRun(runId)
    expect(run).toMatchObject({ status: 'completed', pipelineId, cursor: { trialOfRevision: 1 } })
    expect(store.listDefinitions()).toEqual([])
    expect(store.getDraft(pipelineId)?.trialRunId).toBe(runId)
    // Its own runs only: a trial never makes the clock skip the version in use.
    expect(store.countActiveRuns(pipelineId)).toBe(0)
  })

  it('keeps its own definition to the end, through a pause, a restart and a changed plan', async () => {
    const { pipelineId } = await handIn({
      steps: [
        { employee: '小王', task: 'trial first' },
        { employee: '小李', task: 'trial second' }
      ]
    })
    const first = await confirmWorkflowDraft(runtime, { pipelineId, revision: 1, by: OWNER })
    expect(first.version).toBe(1)
    await handIn({
      steps: [
        { employee: '小王', task: 'changed first' },
        { employee: '小李', task: 'changed second' }
      ]
    })
    pauseAt = 'step-1'
    const runId = await tryWorkflowDraft(runtime, { pipelineId, revision: 2, by: OWNER })
    expect((await engine.waitForRun(runId))?.status).toBe('input-required')
    pauseAt = null
    await discardWorkflowDraft(runtime, { pipelineId, revision: 2, by: OWNER })
    store.dispose()
    store = PelagoPipelinesStore.open(join(dir, 'p.sqlite'))
    startEngine()

    await engine.resumeRun(runId)
    expect((await engine.waitForRun(runId))?.status).toBe('completed')
    expect(worked.map(({ prompt }) => prompt.split('\n')[0])).toEqual(['changed first', 'changed second'])
  })

  it('needs the owner\u2019s word when an employee starts it', async () => {
    const { pipelineId } = await handIn()
    await expect(tryWorkflowDraft(runtime, { pipelineId, revision: 1, by: EMPLOYEE })).rejects.toThrow('[not_answered]')
  })
})
