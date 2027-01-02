// End-to-end and unit tests for the Pelago Direct native `pipeline_create` tool.
import { PIPELINE_CREATE_CARD } from '../pelago-tools/cards/pipeline_create'
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { inProcessPelagoPipelines } from '../bots/pelago-pipelines/pelago-pipelines-ops'
import { PelagoPipelinesStore } from '../bots/pelago-pipelines/pelago-pipelines-store'
import { buildPelagoOrgRosterSection } from '../bots/ztc-shared/pelago-org-preamble'
import * as ztcDefaultsMod from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import * as botSessionTabsMod from '../bots/bot-session-tabs'
import * as botTurnForMod from '../bots/bot-turn-for'
import { encodeIrToAnthropicRequest } from '../model-fabric/model-fabric-anthropic-request-codec'
import { encodeIrToGeminiRequest } from '../model-fabric/model-fabric-gemini-request-encoder'
import { encodeIrToOpenAiChatRequest } from '../model-fabric/model-fabric-openai-request-encoder'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import { createCollabPipeline } from './pelago-direct-collab-pipeline-create'
import { parseCreatePipelineArgs } from './pelago-direct-collab-pipeline-create-args'
import { createPelagoDirectCollabServices } from './pelago-direct-collab-services'
import {
  PELAGO_DIRECT_COLLAB_TOOLS,
  selectDirectCollabToolsForSession
} from './pelago-direct-collab-tool-defs'
import { createCompactToolController } from './pelago-direct-compact-tools'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'

function makeBot(
  id: string,
  name: string,
  role: 'chief' | 'lead' | 'member',
  options?: { managerBotId?: string; paused?: boolean; agent?: Bot['agent'] }
): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: options?.agent ?? 'pelago-direct',
    avatar: null,
    paused: options?.paused ?? false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    org: { role, ...(options?.managerBotId ? { managerBotId: options.managerBotId } : {}) },
    createdAt: 1,
    updatedAt: 1
  }
}

function makeHarness(options: {
  bots: Bot[]
  uiLanguage?: string
  startRunResult?: { runId: string; pipelineId: string; status: string }
  /** A chat a scheduled task is running in: nobody is asking there. */
  scheduledIn?: string
}) {
  const pipeStore = PelagoPipelinesStore.open(':memory:')
  const pipeRemote = inProcessPelagoPipelines(() => pipeStore)
  const orgStore = PelagoOrgStore.open(':memory:')
  const orgRemote = inProcessPelagoOrg(() => orgStore)
  const syncSchedule = vi.fn(async () => undefined)
  const notifyBotsChanged = vi.fn()
  const startRun = vi.fn(async (input: { pipelineId: string }) => ({
    runId: options.startRunResult?.runId ?? 'prun_smoke_001',
    pipelineId: input.pipelineId,
    status: options.startRunResult?.status ?? 'submitted'
  }))

  const runtime = {
    bots: {
      assertEnabled: () => undefined,
      list: () => options.bots
    },
    store: {
      getSettings: () => ({ uiLanguage: options.uiLanguage ?? 'zh' })
    },
    listFolderWorkspaces: () => [],
    listAutomationRuns: () =>
      options.scheduledIn ? [{ chatSessionId: options.scheduledIn, status: 'dispatched' }] : [],
    lookAround: {
      botOfLook: () => null,
      botOfTidyUp: () => null
    },
    pelagoOrg: {
      listDepartments: () => orgRemote.listDepartments(),
      findActiveDelegationForSession: (sessionId: string) =>
        orgRemote.findActiveDelegationBySession(sessionId),
      createProposal: (input: Parameters<typeof orgRemote.createProposal>[0]) =>
        orgRemote.createProposal(input),
      recordAudit: (input: Parameters<typeof orgRemote.appendAudit>[0]) =>
        orgRemote.appendAudit(input)
    },
    pelagoPipelines: {
      store: () => pipeRemote,
      listDefinitions: (enabledOnly?: boolean) => pipeRemote.listDefinitions(enabledOnly),
      listDrafts: () => pipeRemote.listDrafts(),
      syncSchedule,
      hasActivePipelinesForSession: () => false,
      engine: { startRun }
    },
    pelagoA2a: {
      isPipelineExposed: async () => false
    },
    ztcEvents: {
      engine: { listRules: async () => [] }
    },
    notifyBotsChanged
  } as unknown as OrcaRuntimeService

  return {
    runtime,
    pipeStore,
    pipeRemote,
    orgStore,
    orgRemote,
    syncSchedule,
    notifyBotsChanged,
    startRun,
    dispose: () => {
      pipeStore.dispose()
      orgStore.dispose()
    }
  }
}

describe('pipeline_create native tool', () => {
  it('is registered, 4-dialect schema safe, discoverable in compact mode, and gated by role/mode', () => {
    const def = PELAGO_DIRECT_COLLAB_TOOLS.find((t) => t.name === 'pipeline_create')
    expect(def).toBeDefined()
    expect(defaultDirectToolRegistry.get('pipeline_create')).toEqual({
      name: 'pipeline_create',
      accessKind: 'collab',
      compactCategory: 'pipelines',
      untrustedOutput: false
    })

    // Encodes cleanly across Anthropic, OpenAI Chat, and Gemini request encoders.
    const ir = {
      model: 'test-model',
      system: [],
      messages: [{ role: 'user' as const, parts: [{ kind: 'text' as const, text: 'hi' }] }],
      tools: [def!],
      stream: false
    }
    expect(encodeIrToAnthropicRequest(ir, 'claude-sonnet-4-6').tools).toHaveLength(1)
    expect(encodeIrToOpenAiChatRequest(ir, 'gpt-4o').tools).toHaveLength(1)
    expect(encodeIrToGeminiRequest(ir).tools).toHaveLength(1)

    // Compact controller expands pipeline_create on Chinese workflow keyword query.
    const compact = createCompactToolController(PELAGO_DIRECT_COLLAB_TOOLS)
    const expanded = compact.expand({ query: '工作流程' })
    expect(expanded.activated).toContain('pipeline_create')

    // Small-model nested string coercion works cleanly while invalid bounds still fail
    const coerced = parseCreatePipelineArgs({
      name: '小模型参数兼容',
        goal: '给老板的成果',
        assumptions: [], schedule: 'manual',
      steps: [
        {
          employee: '小王',
          task: '写标语',
          ask_owner_after: 'true',
          review: { employee: '小李', criteria: '不超过 15 字', max_rounds: '4' }
        }
      ]
    })
    expect(coerced.steps[0]?.askOwnerAfter).toBe(true)
    expect(coerced.steps[0]?.review?.maxRounds).toBe(4)
    expect(() =>
      parseCreatePipelineArgs({
        name: '超限',
        goal: '给老板的成果',
        assumptions: [], schedule: 'manual',
        steps: [{ employee: '小王', task: '写标语', review: { employee: '小李', criteria: 'ok', max_rounds: '9' } }]
      })
    ).toThrow('"steps[0].review.max_rounds" must be a whole number between 1 and 5')

    const chief = makeBot('chief', '总助', 'chief')
    const lead = makeBot('lead', '组长', 'lead', { managerBotId: 'chief' })
    const member = makeBot('mem', '小王', 'member', { managerBotId: 'lead' })

    const selectNames = (overrides: Partial<Parameters<typeof selectDirectCollabToolsForSession>[0]>) =>
      selectDirectCollabToolsForSession({
        bot: chief,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        policy: 'balanced',
        readOnlyMode: null,
        interactionMode: 'default',
        ...overrides
      }).map((t) => t.name)

    expect(selectNames({ bot: chief })).toContain('pipeline_create')
    expect(selectNames({ bot: lead })).toContain('pipeline_create')
    expect(selectNames({ bot: member })).toContain('pipeline_create')
    expect(selectNames({ actsForOwner: false })).not.toContain('pipeline_create')
    expect(selectNames({ bot: { ...chief, paused: true } })).not.toContain('pipeline_create')
    expect(selectNames({ readOnlyMode: 'look-around' })).not.toContain('pipeline_create')
    expect(selectNames({ interactionMode: 'plan' })).not.toContain('pipeline_create')
    expect(selectNames({ interactionMode: 'ask' })).not.toContain('pipeline_create')

    expect(
      classifyDirectToolPolicy('pipeline_create', {}, {
        permissionMode: 'ask',
        interactionMode: 'default',
        readOnlyMode: null,
        alwaysAllowed: new Set(),
        isBotSession: true,
        actsForOwner: false,
        hasCollabServices: true
      }).decision
    ).toBe('deny')
  })

  it('rejects unknown, duplicate, or paused employees without saving anything', async () => {
    const chief = makeBot('chief', '总助', 'chief')
    const wang1 = makeBot('wang1', '小王', 'member', { managerBotId: 'chief' })
    const dupA = makeBot('dup1', '小张', 'member', { managerBotId: 'chief' })
    const dupB = makeBot('dup2', ' 小张 ', 'member', { managerBotId: 'chief' })
    const pausedLi = makeBot('li1', '小李', 'member', { managerBotId: 'chief', paused: true })
    const harness = makeHarness({ bots: [chief, wang1, dupA, dupB, pausedLi], uiLanguage: 'zh' })
    const defaultsSpy = vi
      .spyOn(ztcDefaultsMod, 'readZtcSharedDefaults')
      .mockResolvedValue({ governancePolicy: 'balanced' } as never)

    try {
      await expect(
        createCollabPipeline(
          harness.runtime,
          chief,
          'sess-chief',
          parseCreatePipelineArgs({
            name: '标语流程',
        goal: '给老板的成果',
        assumptions: [], schedule: 'manual',
            steps: [{ employee: '不存在的人', task: '写标语' }]
          })
        )
      ).rejects.toThrow(/找不到名为「不存在的人」.*小王/)

      await expect(
        createCollabPipeline(
          harness.runtime,
          chief,
          'sess-chief',
          parseCreatePipelineArgs({
            name: '标语流程',
        goal: '给老板的成果',
        assumptions: [], schedule: 'manual',
            steps: [{ employee: '小张', task: '写标语' }]
          })
        )
      ).rejects.toThrow(/重名员工.*小张/)

      await expect(
        createCollabPipeline(
          harness.runtime,
          chief,
          'sess-chief',
          parseCreatePipelineArgs({
            name: '标语流程',
        goal: '给老板的成果',
        assumptions: [], schedule: 'manual',
            steps: [
              {
                employee: '小王',
                task: '写标语',
                review: { employee: '小李', criteria: '不超过15字' }
              }
            ]
          })
        )
      ).rejects.toThrow(/小李.*暂停状态/)

      expect(await harness.pipeRemote.listDefinitions(false)).toEqual([])
      expect(await harness.orgRemote.listProposals()).toEqual([])
    } finally {
      defaultsSpy.mockRestore()
      harness.dispose()
    }
  })

  it('hands in a plan, puts the next revision in its place, and refuses the name of somebody else\u2019s workflow', async () => {
    const chief = makeBot('chief', '总助', 'chief')
    const wang = makeBot('wang', '小王', 'member', { managerBotId: 'chief' })
    const li = makeBot('li', '小李', 'member', { managerBotId: 'chief' })
    const harness = makeHarness({ bots: [chief, wang, li], uiLanguage: 'zh' })
    const defaultsSpy = vi
      .spyOn(ztcDefaultsMod, 'readZtcSharedDefaults')
      .mockResolvedValue({ governancePolicy: 'balanced' } as never)
    const handIn = (plan: Record<string, unknown>) =>
      createCollabPipeline(harness.runtime, chief, 'sess-chief', parseCreatePipelineArgs(plan))

    try {
      const made = await handIn({
        name: '店面标语制作',
        goal: '写标语并检查合格后放到首页',
        steps: [
          {
            employee: '  小王 ',
            task: '写一句咖啡店标语',
            review: { employee: '小李', criteria: '不超过 15 个字', max_rounds: 3 }
          }
        ],
        questions: ['店名'],
        assumptions: [], schedule: 'manual'
      })
      expect(made).toMatchObject({ waitsForOwner: true, revision: 1, changesActiveWorkflow: false })
      const text = String(made.text)
      for (const said of ['店面标语制作', '小王', '小李', '等他确认，还没有启用', '有人启动时才运行', 'confirm_plan']) {
        expect(text).toContain(said)
      }
      expect(await harness.pipeRemote.listDefinitions(false)).toEqual([])
      expect(harness.startRun).not.toHaveBeenCalled()

      const next = await handIn({
        name: '  店面标语制作  ',
        goal: '一句新标语',
        steps: [{ employee: '小王', task: '写一句新的标语' }],
        assumptions: [], schedule: 'manual'
      })
      expect(next).toMatchObject({ pipelineId: made.pipelineId, revision: 2 })
      expect(await harness.pipeRemote.listDrafts()).toHaveLength(1)
      expect(await harness.orgRemote.listProposals()).toEqual([])

      const [draft] = await harness.pipeRemote.listDrafts()
      await harness.pipeRemote.upsertDefinition({
        ...draft!.definition,
        pipelineId: 'pipe_owner_01',
        name: '老板自己的流程',
        ownerBotId: null
      })
      await expect(
        handIn({
          name: '老板自己的流程',
          goal: '覆盖测试',
          steps: [{ employee: '小王', task: '覆盖测试' }],
          assumptions: [], schedule: 'manual'
        })
      ).rejects.toThrow(/不会覆盖/)
      await expect(
        handIn({
          pipeline_id: 'pipe_owner_01',
          name: '改名',
          goal: '覆盖测试',
          steps: [{ employee: '小王', task: '覆盖测试' }],
          assumptions: [], schedule: 'manual'
        })
      ).rejects.toThrow(/belongs to the owner/)
    } finally {
      defaultsSpy.mockRestore()
      harness.dispose()
    }
  })

  it.each([['balanced', undefined], ['balanced', 'sess-chief'], ['approval', undefined]] as const)(
    'makes one plan and no approval sheet beside it (%s policy, scheduled task in %s)',
    async (governancePolicy, scheduledIn) => {
      const chief = makeBot('chief', '总助', 'chief')
      const wang = makeBot('wang', '小王', 'member', { managerBotId: 'chief' })
      const harness = makeHarness({ bots: [chief, wang], uiLanguage: 'zh', scheduledIn })
      const defaultsSpy = vi
        .spyOn(ztcDefaultsMod, 'readZtcSharedDefaults')
        .mockResolvedValue({ governancePolicy } as never)
      try {
        const made = await createCollabPipeline(
          harness.runtime,
          chief,
          'sess-chief',
          parseCreatePipelineArgs({
            name: '每日晨报',
            goal: '每个工作日早上 9 点有一份晨报',
            steps: [{ employee: '小王', task: '写今日晨报' }],
            assumptions: [],
            schedule: '0 9 * * 1-5',
            timezone: 'Asia/Shanghai'
          })
        )
        expect(String(made.text)).toContain('0 9 * * 1-5 (Asia/Shanghai)')
        const [draft] = await harness.pipeRemote.listDrafts()
        expect(draft?.plan.schedule).toEqual({ cron: '0 9 * * 1-5', timezone: 'Asia/Shanghai' })
        expect(await harness.orgRemote.listProposals()).toEqual([])
        expect(await harness.pipeRemote.listDefinitions(false)).toEqual([])
      } finally {
        defaultsSpy.mockRestore()
        harness.dispose()
      }
    }
  )

  it('enforces Team Lead subtree scope and lets ordinary members plan only their own work', async () => {
    const chief = makeBot('chief', '总助', 'chief')
    const lead = makeBot('lead', '组长', 'lead', { managerBotId: 'chief' })
    const sub = makeBot('sub', '小王', 'member', { managerBotId: 'lead' })
    const outsider = makeBot('out', '小赵', 'member', { managerBotId: 'chief' })
    const harness = makeHarness({ bots: [chief, lead, sub, outsider], uiLanguage: 'zh', scheduledIn: 'sess-lead' })
    const defaultsSpy = vi
      .spyOn(ztcDefaultsMod, 'readZtcSharedDefaults')
      .mockResolvedValue({ governancePolicy: 'balanced' } as never)

    try {
      // Lead can create a subtree-only workflow without shared Home card or schedule
      const leadOk = await createCollabPipeline(
        harness.runtime,
        lead,
        'sess-lead',
        parseCreatePipelineArgs({
          name: '组内协作流程',
        goal: '给老板的成果',
        assumptions: [], schedule: 'manual',
          steps: [{ employee: '小王', task: '写周报' }],
          show_on_home: false
        })
      )
      expect(leadOk.waitsForOwner).toBe(true)
      expect(await harness.pipeRemote.listDrafts()).toHaveLength(1)

      // Unasked, a lead puts nothing on Home; and never plans work for people of another team.
      await expect(
        createCollabPipeline(
          harness.runtime,
          lead,
          'sess-lead',
          parseCreatePipelineArgs({
            name: '组长首页流程',
        goal: '给老板的成果',
        assumptions: [], schedule: 'manual',
            steps: [{ employee: '小王', task: '写周报' }],
            show_on_home: true
          })
        )
      ).rejects.toThrow(/not authorized/i)

      await expect(
        createCollabPipeline(
          harness.runtime,
          lead,
          'sess-lead',
          parseCreatePipelineArgs({
            name: '越界流程',
        goal: '给老板的成果',
        assumptions: [], schedule: 'manual',
            steps: [{ employee: '小赵', task: '写周报' }],
            show_on_home: false
          })
        )
      ).rejects.toThrow(/not authorized/i)

      // An ordinary member hands in a plan of their own, which waits for the owner; never one for somebody else.
      const planOfMember = (name: string, employee: string) =>
        createCollabPipeline(
          harness.runtime,
          sub,
          'sess-sub',
          parseCreatePipelineArgs({
            name,
            goal: '给老板的成果',
            assumptions: [], schedule: 'manual',
            steps: [{ employee, task: '写周报' }],
            show_on_home: false
          })
        )
      expect((await planOfMember('成员流程', '小王')).waitsForOwner).toBe(true)
      await expect(planOfMember('替别人排活', '小赵')).rejects.toThrow(/not authorized/i)
      expect(await harness.pipeRemote.listDefinitions(false)).toHaveLength(0)
    } finally {
      defaultsSpy.mockRestore()
      harness.dispose()
    }
  })

  it('rejects external-trigger turns (actsForOwner false) via requireVerifiedOwnerBot and formats plain text via executor', async () => {
    const chief = makeBot('chief', '总助', 'chief')
    const wang = makeBot('wang', '小王', 'member', { managerBotId: 'chief' })
    const harness = makeHarness({ bots: [chief, wang], uiLanguage: 'zh' })
    const defaultsSpy = vi
      .spyOn(ztcDefaultsMod, 'readZtcSharedDefaults')
      .mockResolvedValue({ governancePolicy: 'balanced' } as never)
    const turnForSpy = vi.spyOn(botTurnForMod, 'botTurnFor').mockResolvedValue('someone_else')
    const botOfSessionSpy = vi
      .spyOn(botSessionTabsMod, 'botOfSession')
      .mockImplementation((_bots, sid) => (sid === chief.chatSessionId ? chief : null))

    try {
      const services = createPelagoDirectCollabServices(harness.runtime)
      const rejected = await executeDirectCollabTool(
        'pipeline_create',
        { name: '外部触发流程', goal: '测试', assumptions: [], schedule: 'manual', steps: [{ employee: '小王', task: '写点东西' }] },
        { sessionId: chief.chatSessionId!, initialBotId: chief.id, services, secrets: [] }
      )
      expect(rejected.isError).toBe(true)
      expect(rejected.text).toContain('owner turn provenance')
      expect(await harness.pipeRemote.listDefinitions(false)).toHaveLength(0)

      // When verified as owner turn, executor returns clean plain text (no raw JSON wrapper)
      turnForSpy.mockResolvedValue('owner')
      const ok = await executeDirectCollabTool(
        'pipeline_create',
        { name: '纯文本返回检查', goal: '测试', assumptions: [], schedule: 'manual', steps: [{ employee: '小王', task: '写一段介绍' }] },
        { sessionId: chief.chatSessionId!, initialBotId: chief.id, services, secrets: [] }
      )
      expect(ok.isError).toBe(false)
      expect(ok.text.trim().startsWith('{')).toBe(false)
      expect(ok.text).toContain('纯文本返回检查')
      expect(ok.text).toContain('还没有启用')
    } finally {
      botOfSessionSpy.mockRestore()
      turnForSpy.mockRestore()
      defaultsSpy.mockRestore()
      harness.dispose()
    }
  })

  it('exposes pipeline_create hint only to workflow-capable Pelago Direct employees', async () => {
    const chief = makeBot('chief', '总助', 'chief')
    const lead = makeBot('lead', '组长', 'lead', { managerBotId: 'chief' })
    const member = makeBot('mem', '小王', 'member', { managerBotId: 'lead' })
    const cliChief = makeBot('cli-chief', 'CliChief', 'chief', { agent: 'claude' })
    const memFs = { readText: async () => '# Role\n\nWork well.' }

    const chiefRoster = await buildPelagoOrgRosterSection({
      selfBotId: chief.id,
      sessionAgent: 'pelago-direct',
      allBots: [chief, lead, member],
      policy: 'balanced',
      fs: memFs,
      botsRoot: '/tmp/bots'
    })
    const leadRoster = await buildPelagoOrgRosterSection({
      selfBotId: lead.id,
      sessionAgent: 'pelago-direct',
      allBots: [chief, lead, member],
      policy: 'balanced',
      fs: memFs,
      botsRoot: '/tmp/bots'
    })
    const memberRoster = await buildPelagoOrgRosterSection({
      selfBotId: member.id,
      sessionAgent: 'pelago-direct',
      allBots: [chief, lead, member],
      policy: 'balanced',
      fs: memFs,
      botsRoot: '/tmp/bots'
    })
    const cliRoster = await buildPelagoOrgRosterSection({
      selfBotId: cliChief.id,
      sessionAgent: 'claude',
      allBots: [cliChief, member],
      policy: 'balanced',
      fs: memFs,
      botsRoot: '/tmp/bots'
    })

    expect(chiefRoster).toContain('pipeline_create')
    expect(leadRoster).toContain('pipeline_create')
    expect(memberRoster).not.toContain('pipeline_create')
    // Those on outside programs get the command for the same thing.
    expect(cliRoster).not.toContain('pipeline_create')
    expect(cliRoster).toContain('bot pipeline create --file')
    expect(cliRoster).toContain('bot pipeline confirm|try|discard')
    // The tool says it to whoever takes the tool; whoever types the command reads it here.
    expect(PIPELINE_CREATE_CARD.model.description).toContain('Ask the owner back at most once')
    expect(cliRoster).toContain('Ask back at most once')
    for (const roster of [chiefRoster, cliRoster]) {
      expect(roster).toContain('it is not active before that')
    }
  })
})
