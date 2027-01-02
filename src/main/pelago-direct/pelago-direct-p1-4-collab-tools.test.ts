// Unit tests for P1-4: Native Pelago Direct collaboration tools, policy gates, agent-aware prompts, and auto briefing cards.
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import { botRulesSections } from '../bots/bot-preamble'
import {
  delegationBriefingCardId,
  syncOwnerDelegationBriefingCard
} from '../bots/pelago-org/pelago-delegation-briefing-card'
import {
  buildPelagoDirectivePrompt,
  buildPelagoSuperiorWakePrompt
} from '../bots/pelago-org/pelago-delegation-prompts'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { PelagoDelegationSupervisor } from '../bots/pelago-org/pelago-delegation-supervisor'
import { buildPelagoOrgRosterSection } from '../bots/ztc-shared/pelago-org-preamble'
import type { ZtcCardUpsertInput } from '../bots/ztc-cards/ztc-cards-store'
import {
  buildUnixCliLauncher,
  buildWindowsDevLauncher
} from '../cli/launchers/cli-dev-launcher'
import { executeDirectCollabTool } from './pelago-direct-collab-executor'
import {
  PELAGO_DIRECT_COLLAB_TOOLS,
  selectDirectCollabToolsForSession
} from './pelago-direct-collab-tool-defs'
import { runCollabPipeline } from './pelago-direct-collab-pipeline-ops'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

function makeBot(id: string, name: string, role: 'chief' | 'lead' | 'member', managerBotId?: string): Bot {
  return {
    id,
    name,
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: `sess-${id}`,
    org: { role, ...(managerBotId ? { managerBotId } : {}) },
    createdAt: 1,
    updatedAt: 1
  }
}

function collectForbiddenSchemaKeys(node: unknown, path = ''): string[] {
  const hits: string[] = []
  if (!node || typeof node !== 'object') {
    return hits
  }
  if (Array.isArray(node)) {
    node.forEach((child, idx) => hits.push(...collectForbiddenSchemaKeys(child, `${path}[${idx}]`)))
    return hits
  }
  for (const [k, v] of Object.entries(node)) {
    if (k === 'oneOf' || k === 'anyOf' || k === 'allOf' || k === '$ref' || k === '$defs' || k === 'definitions') {
      hits.push(`${path}.${k}`)
    }
    hits.push(...collectForbiddenSchemaKeys(v, `${path}.${k}`))
  }
  return hits
}

describe('P1-4 Native Pelago Direct Collaboration Tools', () => {
  it('defines all 41 native tools with flat 4-dialect-safe JSON schemas (no oneOf/anyOf/$ref)', () => {
    expect(PELAGO_DIRECT_COLLAB_TOOLS.map((t) => t.name)).toEqual([
      'delegation_dispatch', 'delegation_report', 'delegation_escalate', 'delegation_action',
      'delegation_list', 'delegation_ask', 'delegation_answer', 'delegation_progress',
      'approval_decide', 'approval_request', 'model_runs', 'model_stop', 'company_tool_add', 'company_overview', 'company_checkup', 'teammate_send', 'teammate_reply', 'dashboard_card_upsert',
      'pipeline_list', 'pipeline_create', 'pipeline_run', 'pipeline_run_status', 'shared_memory_read',
      'shared_memory_write', 'im_send_file', 'draft_email', 'workspace_list',
      'code_task_start', 'code_branch_inspect', 'artifact_inspect', 'a2a_list_peers',
      'a2a_delegate', 'subordinate_inspect', 'subordinate_write', 'governance_matrix',
      'run_result', 'automation_create', 'automation_edit', 'automation_trial_accept',
      'run_history', 'automation_emergency_stop'
    ])
    for (const def of PELAGO_DIRECT_COLLAB_TOOLS) {
      expect((def.description ?? '').trim().length).toBeGreaterThan(10)
      expect(def.inputSchema.type).toBe('object')
      expect(collectForbiddenSchemaKeys(def.inputSchema, def.name)).toEqual([])
    }
  })

  it('scopes available collaboration tools by org role, permission mode, and fail-closed gates', () => {
    const chief = makeBot('chief', 'Chief', 'chief')
    const member = makeBot('mem', 'Researcher', 'member', 'chief')

    const chiefTools = selectDirectCollabToolsForSession({
      bot: chief,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default'
    }).map((t) => t.name)
    expect(chiefTools).toContain('delegation_dispatch')
    expect(chiefTools).toContain('delegation_action')
    expect(chiefTools).toContain('dashboard_card_upsert')

    const memberTools = selectDirectCollabToolsForSession({
      bot: member,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default'
    }).map((t) => t.name)
    expect(memberTools).not.toContain('delegation_dispatch')
    expect(memberTools).not.toContain('delegation_action')
    expect(memberTools).toContain('delegation_report')
    expect(memberTools).toContain('shared_memory_write')

    const planTools = selectDirectCollabToolsForSession({
      bot: chief,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'plan'
    }).map((t) => t.name)
    expect(planTools).toEqual([
      'delegation_list',
      'model_runs',
      'company_overview',
      'company_checkup',
      'pipeline_list',
      'pipeline_run_status',
      'shared_memory_read',
      'workspace_list',
      'code_branch_inspect',
      'artifact_inspect',
      'a2a_list_peers',
      'subordinate_inspect',
      'governance_matrix',
      'run_history'
    ])

    expect(
      selectDirectCollabToolsForSession({
        bot: chief,
        isBotHomeSession: true,
        actsForOwner: false,
        hasCollabServices: true,
        readOnlyMode: null,
        interactionMode: 'default'
      })
    ).toEqual([])
    expect(
      selectDirectCollabToolsForSession({
        bot: { ...chief, paused: true },
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        readOnlyMode: null,
        interactionMode: 'default'
      })
    ).toEqual([])
    expect(
      selectDirectCollabToolsForSession({
        bot: chief,
        isBotHomeSession: true,
        actsForOwner: true,
        hasCollabServices: true,
        readOnlyMode: 'look-around',
        interactionMode: 'default'
      })
    ).toEqual([])
  })

  it('allows native collaboration tools without approval deadlocks in strict ask mode only for owner-acting bot sessions', () => {
    const baseCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>()
    }
    expect(
      classifyDirectToolPolicy('delegation_dispatch', {}, {
        ...baseCtx,
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('allow')

    expect(
      classifyDirectToolPolicy('dashboard_card_upsert', {}, {
        ...baseCtx,
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('allow')

    // Fail closed when non-owner, non-bot, read-only, or without services
    expect(
      classifyDirectToolPolicy('delegation_dispatch', {}, {
        ...baseCtx,
        isBotSession: true,
        actsForOwner: false,
        hasCollabServices: true
      }).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('delegation_dispatch', {}, {
        ...baseCtx,
        isBotSession: false,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('delegation_dispatch', {}, {
        ...baseCtx,
        interactionMode: 'plan',
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('delegation_list', {}, {
        ...baseCtx,
        interactionMode: 'plan',
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('allow')
  })

  it('validates inputs and dispatches native tool calls cleanly via executeDirectCollabTool', async () => {
    const upsertCard = vi.fn(async () => ({ ok: true, cardId: 'c1', version: 1 }))
    const runPipeline = vi.fn(async () => ({ ok: true, runId: 'run-1' }))
    const services = {
      dispatchDelegation: vi.fn(async () => ({ ok: true, delegationId: 'D-1' })),
      reportDelegation: vi.fn(),
      escalateDelegation: vi.fn(),
      actOnDelegation: vi.fn(),
      listDelegations: vi.fn(),
      upsertDashboardCard: upsertCard,
      listPipelines: vi.fn(),
      runPipeline,
      getPipelineRunStatus: vi.fn(),
      readSharedMemory: vi.fn(),
      writeSharedMemory: vi.fn()
    } as unknown as PelagoDirectCollabServices
    const ctx = {
      sessionId: 'sess-chief',
      initialBotId: 'chief',
      services,
      secrets: [] as readonly string[]
    }

    const badJson = await executeDirectCollabTool(
      'pipeline_run',
      { pipeline_id: 'pipe-1', input_json: '{not-valid-json' },
      ctx
    )
    expect(badJson.isError).toBe(true)
    expect(runPipeline).not.toHaveBeenCalled()

    const okCard = await executeDirectCollabTool(
      'dashboard_card_upsert',
      {
        card_id: 'c1',
        title: 'Executive Brief',
        status: 'ok',
        markdown: 'All milestones complete.',
        metrics: [{ label: 'Progress', value: '100%', trend: 'up' }]
      },
      ctx
    )
    expect(okCard.isError).toBe(false)
    expect(upsertCard).toHaveBeenCalledWith(
      { sessionId: 'sess-chief', initialBotId: 'chief' },
      expect.objectContaining({
        cardId: 'c1',
        title: 'Executive Brief',
        status: 'ok',
        markdown: 'All milestones complete.',
        metrics: [{ label: 'Progress', value: '100%', trend: 'up' }]
      })
    )
  })

  it('automatically projects and updates Home Executive Briefing Cards across owner directive lifecycle', async () => {
    const rawStore = PelagoOrgStore.open(':memory:')
    const remote = inProcessPelagoOrg(() => rawStore)
    const chief = makeBot('chief', '总助', 'chief')
    const researcher = makeBot('res', '研究员', 'member', 'chief')
    const bots = [chief, researcher]
    const upserts: ZtcCardUpsertInput[] = []

    const supervisor = new PelagoDelegationSupervisor({
      store: () => remote,
      listBots: () => bots,
      readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
      startSubordinateSession: async (bot) => `sess-${bot.id}-${Date.now()}`,
      sendToBotSession: async () => undefined,
      hasActiveWorkersForSession: () => false,
      emitEvent: async () => undefined,
      notifyChanged: () => undefined,
      syncDelegationBriefingCard: (del: PelagoDelegationRecord) =>
        syncOwnerDelegationBriefingCard(
          {
            store: remote,
            bots,
            upsertCard: async (card) => {
              upserts.push(card)
            },
            uiLanguage: 'zh'
          },
          del
        )
    })

    // 1. Owner dispatches top-level directive to Chief
    const root = await supervisor.dispatch({
      issuerBot: null,
      toBot: chief.id,
      title: '完成季度竞品分析与执行简报',
      body: '请安排研究员完成竞品调研，然后汇总最终结论。'
    })
    expect(upserts).toHaveLength(1)
    expect(upserts[0]?.cardId).toBe(delegationBriefingCardId(root.delegationId))
    expect(upserts[0]?.ownerBotId).toBe(chief.id)
    expect(upserts[0]?.status).toBe('running')
    expect(upserts[0]?.subtitle).toContain('进行中')

    // 2. Chief dispatches child delegation to Researcher -> parent card refreshes with subtask progress 0/1
    const child = await supervisor.dispatch({
      issuerBot: chief,
      issuerSessionId: root.assigneeSessionId,
      toBot: researcher.id,
      parentDelegationId: root.delegationId,
      title: '调研竞品定价与核心特性',
      body: '输出对比要点'
    })
    expect(upserts).toHaveLength(2)
    expect(upserts[1]?.cardId).toBe(delegationBriefingCardId(root.delegationId))
    expect(upserts[1]?.subtitle).toContain('0/1')

    // 3. Researcher reports child -> parent card updates to 1/1
    await supervisor.report({
      callerBot: researcher,
      callerSessionId: child.assigneeSessionId ?? undefined,
      delegationId: child.delegationId,
      summary: '已完成三家竞品定价与功能矩阵对比。'
    })
    expect(upserts).toHaveLength(3)
    expect(upserts[2]?.subtitle).toContain('1/1')

    // 4. Chief reports root directive -> briefing card flips to ok + final conclusion
    await supervisor.report({
      callerBot: chief,
      callerSessionId: root.assigneeSessionId ?? undefined,
      delegationId: root.delegationId,
      summary: '季度竞品分析已完成：建议主推 Pro 套餐并强化企业安全审计。'
    })
    expect(upserts).toHaveLength(4)
    expect(upserts[3]?.status).toBe('ok')
    expect(upserts[3]?.subtitle).toContain('待你验收')
    expect(JSON.stringify(upserts[3]?.blocks)).toContain('主推 Pro 套餐')

    // 5. Owner accepts -> briefing card updates to Accepted
    await supervisor.actOnDelegation({
      callerBot: null,
      delegationId: root.delegationId,
      action: 'accept'
    })
    expect(upserts).toHaveLength(5)
    expect(upserts[4]?.subtitle).toContain('已验收')

    rawStore.dispose()
  })

  it('gives native collaboration tool instructions to pelago-direct bots and CLI instructions to external CLI bots', async () => {
    const chief = makeBot('chief', 'Atlas', 'chief')
    const claudeChief: Bot = { ...chief, agent: 'claude' }
    const member = makeBot('mem', 'Nova', 'member', 'chief')

    const directRoster = await buildPelagoOrgRosterSection({
      selfBotId: chief.id,
      sessionAgent: 'pelago-direct',
      allBots: [chief, member],
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    expect(directRoster).toContain('delegation_dispatch')
    expect(directRoster).toContain('dashboard_card_upsert')

    const cliRoster = await buildPelagoOrgRosterSection({
      selfBotId: claudeChief.id,
      sessionAgent: 'claude',
      allBots: [claudeChief, member],
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    expect(cliRoster).toContain('bot dispatch')
    expect(cliRoster).not.toContain('Call `delegation_dispatch`')

    expect(botRulesSections('pelago-direct', false).tools).toContain('dashboard_card_upsert')
    expect(botRulesSections('claude', false).tools).toContain('bot card upsert')

    const dummyRecord = {
      delegationId: 'D-test123',
      title: 'Audit',
      body: 'Run audit',
      acceptanceCriteria: null,
      grantScopes: [],
      resultJson: null
    } as unknown as PelagoDelegationRecord
    expect(buildPelagoDirectivePrompt(dummyRecord, chief, { useNativeCollabTools: true })).toContain(
      'delegation_report'
    )
    expect(
      buildPelagoSuperiorWakePrompt(dummyRecord, 'Nova', 'reported', 'Done', {
        useNativeCollabTools: true
      })
    ).toContain('delegation_action')
  })

  it('enforces P0/P1 audit regressions: canonical balanced tier, manageSubordinates revocation, pipeline subtree isolation, briefing card secret scrubbing/orphan prevention/rework evidence clearing, and dev launcher fail-closed', async () => {
    // 1. Canonical tier enum (`balanced` accepted, `standard` rejected) + object input_json accepted
    const dispatchDelegation = vi.fn(async () => ({ ok: true }))
    const runPipeline = vi.fn(async () => ({ ok: true }))
    const mockServices = {
      dispatchDelegation,
      reportDelegation: vi.fn(),
      escalateDelegation: vi.fn(),
      actOnDelegation: vi.fn(),
      listDelegations: vi.fn(),
      upsertDashboardCard: vi.fn(),
      listPipelines: vi.fn(),
      runPipeline,
      getPipelineRunStatus: vi.fn(),
      readSharedMemory: vi.fn(),
      writeSharedMemory: vi.fn()
    } as unknown as PelagoDirectCollabServices
    const execCtx = { sessionId: 's1', initialBotId: 'chief', services: mockServices, secrets: [] }

    const badTier = await executeDirectCollabTool(
      'delegation_dispatch',
      { to_bot: 'res', title: 'T', body: 'B', tier: 'standard' },
      execCtx
    )
    expect(badTier.isError).toBe(true)
    expect(dispatchDelegation).not.toHaveBeenCalled()

    const goodTier = await executeDirectCollabTool(
      'delegation_dispatch',
      { to_bot: 'res', title: 'T', body: 'B', tier: 'balanced' },
      execCtx
    )
    expect(goodTier.isError).toBe(false)
    expect(dispatchDelegation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ tier: 'balanced' })
    )

    const objInputPipe = await executeDirectCollabTool(
      'pipeline_run',
      { pipeline_id: 'p1', input_json: { env: 'prod' } },
      execCtx
    )
    expect(objInputPipe.isError).toBe(false)
    expect(runPipeline).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ input: { env: 'prod' } })
    )

    // 2. Explicit `org.authority.manageSubordinates = false` revokes dispatch/action tool exposure
    const revokedChief: Bot = {
      ...makeBot('chief', 'Chief', 'chief'),
      org: { role: 'chief', authority: { manageSubordinates: false } }
    }
    const revokedTools = selectDirectCollabToolsForSession({
      bot: revokedChief,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default'
    }).map((t) => t.name)
    expect(revokedTools).not.toContain('delegation_dispatch')
    expect(revokedTools).not.toContain('delegation_action')

    // 3. Subordinate cannot run pipeline targeting superior (P0-1)
    const chief = makeBot('chief', 'Chief', 'chief')
    const member = makeBot('mem', 'Member', 'member', 'chief')
    const fakeRuntime = {
      bots: { list: () => [chief, member] },
      listFolderWorkspaces: () => [],
      pelagoOrg: { listDepartments: async () => [] },
      pelagoPipelines: {
        listDefinitions: async () => [
          {
            pipelineId: 'p-chief',
            name: 'Chief Pipeline',
            enabled: true,
            ownerBotId: chief.id,
            rootNode: {
              id: 'n1',
              kind: 'agent_step',
              title: 'Ask Chief',
              botTarget: chief.id,
              promptTemplate: 'Hi'
            }
          }
        ],
        hasActivePipelinesForSession: () => false,
        engine: { startRun: vi.fn() }
      }
    } as unknown as OrcaRuntimeService
    await expect(
      runCollabPipeline(fakeRuntime, member, 'sess-member-1', { pipelineId: 'p-chief' })
    ).rejects.toThrow(/Not authorized/i)

    // 4. Briefing card: scrubs secrets, clears stale evidence on rework, never resurrects for deleted bots
    const rawStore = PelagoOrgStore.open(':memory:')
    const remote = inProcessPelagoOrg(() => rawStore)
    const upserted: ZtcCardUpsertInput[] = []
    const removed: [string, string][] = []
    let liveBots: Bot[] = [chief]
    const created = await remote.createDelegation({
      issuerBotId: null,
      assigneeBotId: chief.id,
      title: 'Secret check sk-secret-token-12345',
      body: 'Body with sk-secret-token-12345',
      notifyPolicy: 'each',
      grantScopes: [],
      depth: 1,
      maxRevisions: 2,
      timeoutMs: 60_000
    })
    const active = (await remote.updateDelegation(created.delegationId, {
      status: 'in_progress',
      revisionCount: 1,
      feedback: 'Fix formatting without sk-secret-token-12345',
      resultJson: JSON.stringify({ artifactIds: ['art_12345678'] })
    }))!
    await syncOwnerDelegationBriefingCard(
      {
        store: remote,
        listBots: () => liveBots,
        upsertCard: async (c) => {
          upserted.push(c)
        },
        removeCard: async (ownerId, cardId) => {
          removed.push([ownerId, cardId])
        },
        readUiLanguage: () => 'zh-CN',
        collectVaultSecrets: async () => ['sk-secret-token-12345']
      },
      active
    )
    expect(upserted).toHaveLength(1)
    expect(upserted[0]?.title).not.toContain('sk-secret-token-12345')
    expect(JSON.stringify(upserted[0]?.blocks)).not.toContain('sk-secret-token-12345')
    expect(upserted[0]?.subtitle).toContain('退回修改中')
    expect(upserted[0]?.evidence).toBeNull()

    // Deleting the bot removes the card instead of resurrecting an orphan card
    liveBots = []
    await syncOwnerDelegationBriefingCard(
      {
        store: remote,
        listBots: () => liveBots,
        upsertCard: async (c) => {
          upserted.push(c)
        },
        removeCard: async (ownerId, cardId) => {
          removed.push([ownerId, cardId])
        }
      },
      active
    )
    expect(upserted).toHaveLength(1)
    expect(removed).toEqual([[chief.id, delegationBriefingCardId(active.delegationId)]])
    rawStore.dispose()

    // 5. Dev launcher fails closed for structured sessions and uses delayed expansion on Windows (P0-2 & P1-5)
    const winCmd = buildWindowsDevLauncher('C:\\App\\electron.exe', 'C:\\App\\out\\cli\\index.js', 'C:\\Users\\Me\\AppData')
    expect(winCmd).toContain('EnableDelayedExpansion')
    expect(winCmd).toContain('!NODE_OPTIONS!')
    expect(winCmd).toContain('!ORCA_STRUCTURED_SESSION!')
    expect(winCmd).not.toContain('%NODE_OPTIONS%')
    expect(() =>
      buildWindowsDevLauncher('C:\\App\\electron.exe&calc', 'C:\\App\\out\\cli\\index.js', 'C:\\Data')
    ).toThrow(/Unsafe character/i)
    const unixSh = buildUnixCliLauncher('/app/electron', '/app/out/cli/index.js', '/data')
    expect(unixSh).toContain('ORCA_STRUCTURED_SESSION')
  })

  it('[R1-08] exposes native teammate_send to members without shell, validates delivery, and denies pelago orchestration send in run_shell', async () => {
    const chief = makeBot('chief', 'Chief', 'chief')
    const member = makeBot('mem', 'Researcher', 'member', 'chief')

    const memberTools = selectDirectCollabToolsForSession({
      bot: member,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default'
    }).map((t) => t.name)
    expect(memberTools).toContain('teammate_send')
    expect(memberTools).not.toContain('delegation_dispatch')

    const planTools = selectDirectCollabToolsForSession({
      bot: member,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'plan'
    }).map((t) => t.name)
    expect(planTools).not.toContain('teammate_send')

    const sendTeammateMessage = vi.fn(async () => ({
      ok: true,
      id: 'msg-track-42',
      to: 'bot:chief',
      targetBotId: chief.id,
      targetBotName: chief.name
    }))
    const services = {
      sendTeammateMessage
    } as unknown as PelagoDirectCollabServices
    const ctx = {
      sessionId: 'sess-mem',
      initialBotId: member.id,
      services,
      secrets: [] as readonly string[]
    }

    const okRes = await executeDirectCollabTool(
      'teammate_send',
      {
        to_bot: 'chief',
        kind: 'question',
        body: 'Please review the attached section.',
        subject: 'Draft check'
      },
      ctx
    )
    expect(okRes.isError).toBe(false)
    expect(okRes.text).toContain('msg-track-42')
    expect(sendTeammateMessage).toHaveBeenCalledWith(
      { sessionId: 'sess-mem', initialBotId: member.id },
      {
        toBot: 'chief',
        kind: 'question',
        body: 'Please review the attached section.',
        subject: 'Draft check',
        newChat: false
      }
    )

    const missingTo = await executeDirectCollabTool(
      'teammate_send',
      { to_bot: '', kind: 'question', body: 'Hi' },
      ctx
    )
    expect(missingTo.isError).toBe(true)

    const badKind = await executeDirectCollabTool(
      'teammate_send',
      { to_bot: 'chief', kind: 'ping', body: 'Hi' },
      ctx
    )
    expect(badKind.isError).toBe(true)

    const missingBody = await executeDirectCollabTool(
      'teammate_send',
      { to_bot: 'chief', kind: 'handoff', body: '   ' },
      ctx
    )
    expect(missingBody.isError).toBe(true)

    // Policy: teammate_send allowed in owner-acting bot session without approval deadlock, denied on !actsForOwner
    const baseCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>()
    }
    expect(
      classifyDirectToolPolicy('teammate_send', { to: 'chief', message: 'hi' }, {
        ...baseCtx,
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy('teammate_send', { to: 'chief', message: 'hi' }, {
        ...baseCtx,
        isBotSession: true,
        actsForOwner: false,
        hasCollabServices: true
      }).decision
    ).toBe('deny')

    // Policy: defensive run_shell deny for `pelago/orca orchestration send` in pelago-direct bot sessions
    for (const cmd of [
      'pelago orchestration send --help',
      'pelago orchestration send --to bot:chief "hello"',
      'orca orchestration send --to bot:chief "hello"',
      'pelago.cmd orchestration send --to bot:chief "hello"'
    ]) {
      const verdict = classifyDirectToolPolicy('run_shell', { command: cmd }, {
        ...baseCtx,
        permissionMode: 'full-access',
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      })
      expect(verdict.decision).toBe('deny')
      if (verdict.decision === 'deny') {
        expect(verdict.reason).toContain('teammate_send')
      }
    }
  })

  it('[R2-04] exposes native teammate_reply to non-manager pelago-direct peers, executes in-process with secret scrubbing, and blocks orca-dev/pelago orchestration reply via run_shell', async () => {
    const chief = makeBot('chief', 'Chief', 'chief')
    const member = makeBot('mem', 'Researcher', 'member', 'chief')

    const memberTools = selectDirectCollabToolsForSession({
      bot: member,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default'
    }).map((t) => t.name)
    expect(memberTools).toContain('teammate_reply')
    expect(memberTools).not.toContain('delegation_dispatch')

    const planTools = selectDirectCollabToolsForSession({
      bot: member,
      isBotHomeSession: true,
      actsForOwner: true,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'plan'
    }).map((t) => t.name)
    expect(planTools).not.toContain('teammate_reply')

    const replyTeammateMessage = vi.fn(async () => ({
      ok: true,
      id: 'msg-reply-99',
      inReplyTo: 'msg-ask-42',
      to: 'bot:chief'
    }))
    const services = {
      replyTeammateMessage
    } as unknown as PelagoDirectCollabServices
    const ctx = {
      sessionId: 'sess-mem',
      initialBotId: member.id,
      services,
      secrets: ['sk-vault-secret-999'] as readonly string[]
    }

    const okReply = await executeDirectCollabTool(
      'teammate_reply',
      { message_id: 'msg-ask-42', body: 'All three metrics verified.' },
      ctx
    )
    expect(okReply.isError).toBe(false)
    expect(okReply.text).toContain('msg-reply-99')
    expect(replyTeammateMessage).toHaveBeenCalledWith(
      { sessionId: 'sess-mem', initialBotId: member.id },
      { messageId: 'msg-ask-42', body: 'All three metrics verified.' }
    )

    // Validation rejects missing message_id or empty body
    expect(
      (await executeDirectCollabTool('teammate_reply', { message_id: '', body: 'hi' }, ctx)).isError
    ).toBe(true)
    expect(
      (await executeDirectCollabTool('teammate_reply', { message_id: 'msg-1', body: '   ' }, ctx)).isError
    ).toBe(true)

    // Policy: teammate_reply auto-allowed for owner-acting bot sessions, denied on !actsForOwner / plan
    const baseCtx = {
      permissionMode: 'ask' as const,
      interactionMode: 'default' as const,
      readOnlyMode: null,
      alwaysAllowed: new Set<string>()
    }
    expect(
      classifyDirectToolPolicy('teammate_reply', { message_id: 'msg-1', body: 'ok' }, {
        ...baseCtx,
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('allow')
    expect(
      classifyDirectToolPolicy('teammate_reply', { message_id: 'msg-1', body: 'ok' }, {
        ...baseCtx,
        isBotSession: true,
        actsForOwner: false,
        hasCollabServices: true
      }).decision
    ).toBe('deny')
    expect(
      classifyDirectToolPolicy('teammate_reply', { message_id: 'msg-1', body: 'ok' }, {
        ...baseCtx,
        interactionMode: 'plan',
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      }).decision
    ).toBe('deny')

    // Policy: run_shell denies orca-dev / orca / pelago orchestration send & reply (including .cmd/.exe & quoted/env launchers)
    for (const cmd of [
      'orca-dev orchestration reply --id msg_123 --body "done"',
      'orca-dev.cmd orchestration reply --id msg_123 --body "done"',
      'orca.exe orchestration reply --id msg_123 --body "done"',
      'pelago orchestration reply --id msg_123 --body "done"',
      '"${ORCA_CLI_COMMAND:-orca}" orchestration reply --id msg_123 --body "done"',
      'C:\\tools\\orca-dev.cmd orchestration send --to bot:chief "hi"'
    ]) {
      const verdict = classifyDirectToolPolicy('run_shell', { command: cmd }, {
        ...baseCtx,
        permissionMode: 'full-access',
        isBotSession: true,
        actsForOwner: true,
        hasCollabServices: true
      })
      expect(verdict.decision, cmd).toBe('deny')
      if (verdict.decision === 'deny') {
        expect(verdict.reason).toContain('teammate_reply')
      }
    }

    // Preamble & roster instruct pelago-direct bots to use teammate_reply (while external CLI bots keep orchestration reply)
    const directRoster = await buildPelagoOrgRosterSection({
      selfBotId: member.id,
      sessionAgent: 'pelago-direct',
      allBots: [chief, member],
      policy: 'balanced',
      fs: { readText: async () => null },
      botsRoot: '/tmp/bots'
    })
    expect(directRoster).toContain(chief.name)
    expect(botRulesSections('pelago-direct', false, 'member').rules).toContain('`teammate_reply`')
    expect(botRulesSections('claude', false).tools).not.toContain('teammate_reply')
  })
})
