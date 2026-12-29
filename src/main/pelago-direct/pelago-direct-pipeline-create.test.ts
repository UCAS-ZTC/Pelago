// End-to-end and unit tests for the Pelago Direct native `pipeline_create` tool.
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { applyApprovedPipelineProposal } from '../bots/pelago-pipelines/pelago-pipeline-governance-apply'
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
        steps: [{ employee: '小王', task: '写标语', review: { employee: '小李', criteria: 'ok', max_rounds: '9' } }]
      })
    ).toThrow(/between 1 and 5/i)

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
    expect(selectNames({ bot: member })).not.toContain('pipeline_create')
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

  it('saves, updates same-owner duplicate name, refuses overwriting another owner, and runs on run_now', async () => {
    const chief = makeBot('chief', '总助', 'chief')
    const wang = makeBot('wang', '小王', 'member', { managerBotId: 'chief' })
    const li = makeBot('li', '小李', 'member', { managerBotId: 'chief' })
    const harness = makeHarness({ bots: [chief, wang, li], uiLanguage: 'zh' })
    const defaultsSpy = vi
      .spyOn(ztcDefaultsMod, 'readZtcSharedDefaults')
      .mockResolvedValue({ governancePolicy: 'balanced' } as never)

    try {
      // 1. First create + run_now (case/whitespace tolerant name match)
      const created = await createCollabPipeline(
        harness.runtime,
        chief,
        'sess-chief',
        parseCreatePipelineArgs({
          name: '店面标语制作',
          description: '写标语并检查合格后放到首页',
          steps: [
            {
              employee: '  小王 ',
              task: '写一句咖啡店标语',
              review: {
                employee: '小李',
                criteria: '不超过 15 个字，突出新鲜现磨',
                max_rounds: 3,
                if_still_failing: 'ask_owner'
              }
            }
          ],
          questions: ['店名'],
          show_on_home: true,
          run_now: true
        })
      )
      expect(created.proposed).toBe(false)
      expect(created.updated).toBe(false)
      expect(created.version).toBe(1)
      expect(created.runId).toBe('prun_smoke_001')
      expect(harness.startRun).toHaveBeenCalledTimes(1)
      const text = String(created.text)
      expect(text).toContain('店面标语制作')
      expect(text).toContain('小王')
      expect(text).toContain('小李')
      expect(text).toContain('自动化 > 工作流程')
      expect(text).toContain('prun_smoke_001')
      expect(text).not.toContain('完成后会叫醒你')

      // 2. Recreating same name by same owner updates in place (no duplicate)
      const updated = await createCollabPipeline(
        harness.runtime,
        chief,
        'sess-chief',
        parseCreatePipelineArgs({
          name: '  店面标语制作  ',
          steps: [{ employee: '小王', task: '写一句新的标语' }],
          show_on_home: true,
          run_now: false
        })
      )
      expect(updated.proposed).toBe(false)
      expect(updated.updated).toBe(true)
      expect(updated.pipelineId).toBe(created.pipelineId)
      expect(updated.version).toBe(2)
      expect(await harness.pipeRemote.listDefinitions(false)).toHaveLength(1)

      // 3. Another owner's same-name workflow must NOT be overwritten
      const existingDefs = await harness.pipeRemote.listDefinitions(false)
      await harness.pipeRemote.upsertDefinition({
        ...existingDefs[0]!,
        pipelineId: 'pipe_owner_01',
        name: '老板自己的流程',
        ownerBotId: null
      })
      await expect(
        createCollabPipeline(
          harness.runtime,
          chief,
          'sess-chief',
          parseCreatePipelineArgs({
            name: '老板自己的流程',
            steps: [{ employee: '小王', task: '覆盖测试' }]
          })
        )
      ).rejects.toThrow(/不会覆盖/)
      const untouched = await harness.pipeRemote.getDefinition('pipe_owner_01')
      expect(untouched?.ownerBotId).toBeNull()
    } finally {
      defaultsSpy.mockRestore()
      harness.dispose()
    }
  })

  it('saves a scheduled workflow with a card on Home at once when the owner asked for it in the chat', async () => {
    const chief = makeBot('chief', '总助', 'chief')
    const lead = makeBot('lead', '组长', 'lead', { managerBotId: 'chief' })
    const wang = makeBot('wang', '小王', 'member', { managerBotId: 'lead' })
    const harness = makeHarness({ bots: [chief, lead, wang], uiLanguage: 'zh' })
    const defaultsSpy = vi
      .spyOn(ztcDefaultsMod, 'readZtcSharedDefaults')
      .mockResolvedValue({ governancePolicy: 'balanced' } as never)
    try {
      for (const [bot, name] of [[chief, '每日晨报'], [lead, '组内晨报']] as const) {
        const made = await createCollabPipeline(
          harness.runtime,
          bot,
          `sess-${bot.id}`,
          parseCreatePipelineArgs({
            name,
            steps: [{ employee: '小王', task: '写今日晨报' }],
            schedule: '0 9 * * 1-5'
          })
        )
        expect([name, made.proposed]).toEqual([name, false])
      }
      expect(await harness.orgRemote.listProposals()).toHaveLength(0)
      expect(await harness.pipeRemote.listDefinitions(false)).toHaveLength(2)
    } finally {
      defaultsSpy.mockRestore()
      harness.dispose()
    }
  })

  it('queues an owner approval proposal without saving directly under the approval policy, or for a schedule nobody asked for', async () => {
    const chief = makeBot('chief', '总助', 'chief')
    const wang = makeBot('wang', '小王', 'member', { managerBotId: 'chief' })
    const harness = makeHarness({ bots: [chief, wang], uiLanguage: 'zh', scheduledIn: 'sess-chief' })
    const defaultsSpy = vi
      .spyOn(ztcDefaultsMod, 'readZtcSharedDefaults')
      .mockResolvedValue({ governancePolicy: 'balanced' } as never)

    try {
      // A scheduled task that makes another one: the owner agrees first, even under the balanced policy.
      const proposed = await createCollabPipeline(
        harness.runtime,
        chief,
        'sess-chief',
        parseCreatePipelineArgs({
          name: '每日晨报',
          steps: [{ employee: '小王', task: '写今日晨报' }],
          schedule: '0 9 * * 1-5',
          run_now: true
        })
      )
      expect(proposed.proposed).toBe(true)
      expect(proposed.proposalId).toBeTruthy()
      expect(String(proposed.text)).toContain('已交给老板批准，不要重复建')
      // Not saved directly, and run_now did not run before approval
      expect(await harness.pipeRemote.listDefinitions(false)).toHaveLength(0)
      expect(harness.startRun).not.toHaveBeenCalled()

      // Approving the created proposal applies cleanly via the real governance executor
      const proposals = await harness.orgRemote.listProposals()
      expect(proposals).toHaveLength(1)
      const payload = JSON.parse(proposals[0]!.payloadJson) as Record<string, unknown>
      await applyApprovedPipelineProposal(
        harness.runtime,
        'pipeline.upsert',
        proposals[0]!.targetId,
        payload
      )
      const savedAfterApproval = await harness.pipeRemote.listDefinitions(false)
      expect(savedAfterApproval).toHaveLength(1)
      expect(savedAfterApproval[0]?.name).toBe('每日晨报')
      expect(savedAfterApproval[0]?.schedule?.cron).toBe('0 9 * * 1-5')

      // Approval policy (Mode C) also queues a proposal without saving even without a schedule
      defaultsSpy.mockResolvedValue({ governancePolicy: 'approval' } as never)
      const modeCProposed = await createCollabPipeline(
        harness.runtime,
        chief,
        'sess-chief',
        parseCreatePipelineArgs({
          name: '审批模式流程',
          steps: [{ employee: '小王', task: '写日报' }],
          show_on_home: false
        })
      )
      expect(modeCProposed.proposed).toBe(true)
      expect(String(modeCProposed.text)).toContain('已交给老板批准，不要重复建')
      expect(await harness.pipeRemote.listDefinitions(false)).toHaveLength(1)
    } finally {
      defaultsSpy.mockRestore()
      harness.dispose()
    }
  })

  it('enforces Team Lead subtree scope and blocks ordinary members via governance', async () => {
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
          steps: [{ employee: '小王', task: '写周报' }],
          show_on_home: false
        })
      )
      expect(leadOk.proposed).toBe(false)
      expect(await harness.pipeRemote.listDefinitions(false)).toHaveLength(1)

      // Unasked, a lead puts nothing on Home; and never plans work for people of another team.
      await expect(
        createCollabPipeline(
          harness.runtime,
          lead,
          'sess-lead',
          parseCreatePipelineArgs({
            name: '组长首页流程',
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
            steps: [{ employee: '小赵', task: '写周报' }],
            show_on_home: false
          })
        )
      ).rejects.toThrow(/not authorized/i)

      // Ordinary member is always denied by governance
      await expect(
        createCollabPipeline(
          harness.runtime,
          sub,
          'sess-sub',
          parseCreatePipelineArgs({
            name: '员工自建流程',
            steps: [{ employee: '小王', task: '写周报' }],
            show_on_home: false
          })
        )
      ).rejects.toThrow(/not authorized/i)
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
        { name: '外部触发流程', steps: [{ employee: '小王', task: '写点东西' }] },
        { sessionId: chief.chatSessionId!, initialBotId: chief.id, services, secrets: [] }
      )
      expect(rejected.isError).toBe(true)
      expect(rejected.text).toContain('owner turn provenance')
      expect(await harness.pipeRemote.listDefinitions(false)).toHaveLength(0)

      // When verified as owner turn, executor returns clean plain text (no raw JSON wrapper)
      turnForSpy.mockResolvedValue('owner')
      const ok = await executeDirectCollabTool(
        'pipeline_create',
        { name: '纯文本返回检查', steps: [{ employee: '小王', task: '写一段介绍' }] },
        { sessionId: chief.chatSessionId!, initialBotId: chief.id, services, secrets: [] }
      )
      expect(ok.isError).toBe(false)
      expect(ok.text.trim().startsWith('{')).toBe(false)
      expect(ok.text).toContain('纯文本返回检查')
      expect(ok.text).toContain('自动化 > 工作流程')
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
    expect(cliRoster).not.toContain('pipeline_create')
  })
})
