import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type * as BotHomeModule from '../../../bots/bot-home'
import type { PelagoModelChange } from '../../../../shared/ztc-bots/pelago-model-change'

const mocks = vi.hoisted(() => ({
  authorizePelagoGovernance: vi.fn(),
  applyDepartmentMemberAssign: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({})),
  releaseHeldBotMail: vi.fn(),
  dropUnreadBotRequests: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  syncBotActiveSessionsAfterModelUpdate: vi.fn<(...args: unknown[]) => Promise<unknown>>(
    async () => {}
  ),
  linkCompanySkills: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  linkBotOwnSkills: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  readText: vi.fn<(...args: unknown[]) => Promise<string | null>>(async () => '# Initial SOUL\n'),
  writeText: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {})
}))

vi.mock('../../../bots/pelago-org/pelago-governance-runtime-auth', () => ({
  authorizePelagoGovernance: (...args: unknown[]) => mocks.authorizePelagoGovernance(...args)
}))
vi.mock('../../../bots/pelago-org/pelago-department-mutations', () => ({
  applyDepartmentMemberAssign: (...args: unknown[]) => mocks.applyDepartmentMemberAssign(...args)
}))
vi.mock('../../../bots/pelago-model-routing/pelago-model-registry-store', async (original) => ({
  ...(await original<object>()),
  readModelCatalogOverrides: async () => []
}))
vi.mock('../../../bots/bot-paused-mail', () => ({
  releaseHeldBotMail: (...args: unknown[]) => mocks.releaseHeldBotMail(...args)
}))
vi.mock('./orchestration/messaging/bot-request-outcome', () => ({
  dropUnreadBotRequests: (...args: unknown[]) => mocks.dropUnreadBotRequests(...args)
}))
vi.mock('../../../bots/pelago-bot-provider-switch', () => ({
  syncBotActiveSessionsAfterModelUpdate: (...args: unknown[]) =>
    mocks.syncBotActiveSessionsAfterModelUpdate(...args)
}))
vi.mock('../../../bots/ztc-shared/ztc-shared-defaults-and-skills', () => ({}))
vi.mock('../../../bots/ztc-shared/ztc-company-skills', () => ({
  linkCompanySkills: (...args: unknown[]) => mocks.linkCompanySkills(...args)
}))
vi.mock('../../../bots/bot-own-skills', () => ({
  linkBotOwnSkills: (...args: unknown[]) => mocks.linkBotOwnSkills(...args)
}))
vi.mock('../../../bots/bot-home', async () => {
  const actual = await vi.importActual<typeof BotHomeModule>('../../../bots/bot-home')
  return {
    ...actual,
    botHomeFolder: (bot: { id: string }) => `/virtual-bots/${bot.id}`,
    localBotHomeFilesystem: {
      readText: (...args: unknown[]) => mocks.readText(...args),
      writeText: (...args: unknown[]) => mocks.writeText(...args)
    }
  }
})

import { BOT_CREATE_METHOD } from './bots-create'
import { rollbackBotConfigureAudit } from '../../../bots/pelago-org/pelago-governance-bot-rollback'
import { PELAGO_CONFIGURE_BOT_METHOD } from './pelago-org-configure-method'

function makeBot(id: string, name: string, overrides: Partial<Bot> = {}): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: null,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.applyDepartmentMemberAssign.mockResolvedValue({})
  mocks.dropUnreadBotRequests.mockResolvedValue()
  mocks.syncBotActiveSessionsAfterModelUpdate.mockResolvedValue(undefined)
  mocks.linkCompanySkills.mockResolvedValue()
  mocks.linkBotOwnSkills.mockResolvedValue()
  mocks.readText.mockResolvedValue('# Initial SOUL\n')
  mocks.writeText.mockResolvedValue()
})

describe('bots.create governance wiring & pelago-org-configure-method lifecycle hooks', () => {
  it('routes bot callers of bots.create through governance (propose, allow with departmentId + audit, and block escalation)', async () => {
    const chief = makeBot('chief-1', 'Chief', { org: { role: 'chief', managerBotId: null } })
    const createdBot = makeBot('bot-qa', 'QA Bot')
    const createProposal = vi.fn(async (input: Record<string, unknown>) => ({
      proposalId: 'P-bot-create-1',
      ...input
    }))
    const recordAudit = vi.fn(async () => ({}))
    const botsCreate = vi.fn(async () => createdBot)
    const runtime = {
      bots: {
        assertEnabled: () => {},
        list: () => [chief],
        create: botsCreate
      },
      pelagoOrg: {
        createProposal,
        recordAudit,
        listDepartments: async () => [{ deptId: 'dept-qa', name: 'QA' }]
      }
    }
    const ctx = {
      runtime,
      caller: { kind: 'local-cli' as const }
    }

    // 1. Propose verdict queues governance proposal instead of creating immediately
    mocks.authorizePelagoGovernance.mockResolvedValueOnce({
      verdict: 'propose',
      actorKind: 'bot',
      actorBot: chief,
      authorizedByBotId: null,
      delegationId: null
    })
    const proposed = await BOT_CREATE_METHOD.handler(
      {
        name: 'QA Bot',
        agent: 'pelago-direct',
        org: { role: 'member', departmentId: 'dept-qa' },
        callerSessionId: 'sess-chief',
        reason: 'Need automated QA'
      } as never,
      ctx as never
    )
    expect(proposed).toMatchObject({
      pendingApproval: true,
      proposal: { proposalId: 'P-bot-create-1', action: 'bot.create' }
    })
    expect(botsCreate).not.toHaveBeenCalled()

    // 2. Allow verdict creates subordinate, binds departmentId, and writes rollback-capable audit
    mocks.authorizePelagoGovernance.mockResolvedValueOnce({
      verdict: 'allow',
      actorKind: 'bot',
      actorBot: chief,
      authorizedByBotId: null,
      delegationId: null
    })
    const allowed = await BOT_CREATE_METHOD.handler(
      {
        name: 'QA Bot',
        agent: 'pelago-direct',
        org: { role: 'member', departmentId: 'dept-qa' },
        skipFirstRun: true,
        callerSessionId: 'sess-chief',
        reason: 'Autonomous hire'
      } as never,
      ctx as never
    )
    expect(allowed).toEqual({ bot: createdBot })
    expect(botsCreate).toHaveBeenCalledTimes(1)
    expect(mocks.applyDepartmentMemberAssign).toHaveBeenCalledWith(
      runtime,
      'dept-qa',
      ['bot-qa'],
      true
    )
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'bot.create',
        targetId: 'bot-qa',
        beforeJson: JSON.stringify({ existed: false })
      })
    )

    // 3. Privilege escalation (role=chief) by bot caller is blocked before creation
    mocks.authorizePelagoGovernance.mockResolvedValueOnce({
      verdict: 'allow',
      actorKind: 'bot',
      actorBot: chief,
      authorizedByBotId: null,
      delegationId: null
    })
    await expect(
      BOT_CREATE_METHOD.handler(
        {
          name: 'Shadow Chief',
          agent: 'pelago-direct',
          org: { role: 'chief' },
          callerSessionId: 'sess-chief'
        } as never,
        ctx as never
      )
    ).rejects.toThrow(/cannot assign role "chief"/i)

    // 4. Bot caller CANNOT spawn a subordinate with a frontier model inside an economy-capped department
    const econDept = {
      deptId: 'dept-econ',
      name: 'Economy Ops',
      parentDeptId: null,
      headBotId: null,
      modelPolicy: { routingMode: 'autonomous', maxTier: 'economy' }
    }
    const fixedDept = {
      deptId: 'dept-fixed',
      name: 'Fixed Ops',
      parentDeptId: null,
      headBotId: null,
      modelPolicy: { routingMode: 'fixed' }
    }
    const policyRuntime = {
      ...runtime,
      pelagoOrg: {
        ...runtime.pelagoOrg,
        listDepartments: async () => [econDept, fixedDept]
      }
    }
    const policyCtx = { runtime: policyRuntime, caller: { kind: 'local-cli' as const } }
    mocks.authorizePelagoGovernance.mockResolvedValueOnce({
      verdict: 'allow',
      actorKind: 'bot',
      actorBot: chief,
      authorizedByBotId: null,
      delegationId: null
    })
    await expect(
      BOT_CREATE_METHOD.handler(
        {
          name: 'Expensive Hire',
          agent: 'claude',
          launch: { model: 'claude-opus-4-6' },
          departmentId: 'dept-econ',
          org: { role: 'member', departmentId: 'dept-econ' },
          callerSessionId: 'sess-chief'
        } as never,
        policyCtx as never
      )
    ).rejects.toThrow(/exceeds.*allowed ceiling/i)

    // 5. Bot caller CANNOT spawn a subordinate in a routingMode="fixed" department
    mocks.authorizePelagoGovernance.mockResolvedValueOnce({
      verdict: 'allow',
      actorKind: 'bot',
      actorBot: chief,
      authorizedByBotId: null,
      delegationId: null
    })
    await expect(
      BOT_CREATE_METHOD.handler(
        {
          name: 'Fixed Dept Hire',
          agent: 'pelago-direct',
          departmentId: 'dept-fixed',
          org: { role: 'member', departmentId: 'dept-fixed' },
          callerSessionId: 'sess-chief'
        } as never,
        policyCtx as never
      )
    ).rejects.toThrow(/routingMode is "fixed"/i)
  })

  it('calls onBotUnavailable on pause, releaseHeldBotMail on resume, and records modelFabric in beforeJson/afterJson', async () => {
    const target = makeBot('bot-worker', 'Worker', {
      paused: false,
      modelFabric: { providerId: 'prov-1', modelId: 'deepseek-chat' }
    })
    const onOrgUnavailable = vi.fn(async () => {})
    const onPipelinesUnavailable = vi.fn()
    const recordAudit = vi.fn(async () => ({}))
    let currentBot = { ...target }
    const runtime = {
      bots: {
        list: () => [currentBot],
        update: vi.fn(async (_id: string, patch: Partial<Bot>) => {
          currentBot = { ...currentBot, ...patch }
          return currentBot
        })
      },
      pelagoOrg: {
        onBotUnavailable: onOrgUnavailable,
        recordAudit
      },
      pelagoPipelines: {
        onBotUnavailable: onPipelinesUnavailable
      }
    }
    mocks.authorizePelagoGovernance.mockResolvedValue({
      verdict: 'allow',
      actorKind: 'owner',
      actorBot: null,
      authorizedByBotId: null,
      delegationId: null
    })

    // Pause -> triggers both pelagoOrg.onBotUnavailable AND pelagoPipelines.onBotUnavailable, and captures modelFabric in beforeJson
    await PELAGO_CONFIGURE_BOT_METHOD.handler(
      { botId: 'bot-worker', paused: true } as never,
      { runtime } as never
    )
    expect(onOrgUnavailable).toHaveBeenCalledWith('bot-worker', expect.stringContaining('paused'))
    expect(onPipelinesUnavailable).toHaveBeenCalledWith(
      'bot-worker',
      expect.stringContaining('paused')
    )
    expect(mocks.releaseHeldBotMail).not.toHaveBeenCalled()
    const firstAuditArg = (recordAudit.mock.calls[0] as unknown as [{ beforeJson: string }])[0]
    expect(JSON.parse(firstAuditArg.beforeJson).modelFabric).toEqual({
      providerId: 'prov-1',
      modelId: 'deepseek-chat'
    })

    // Resume -> triggers releaseHeldBotMail
    await PELAGO_CONFIGURE_BOT_METHOD.handler(
      { botId: 'bot-worker', paused: false } as never,
      { runtime } as never
    )
    expect(mocks.releaseHeldBotMail).toHaveBeenCalledWith(
      runtime,
      expect.objectContaining({ id: 'bot-worker', paused: false })
    )
    // Non-model updates (pause/resume) must NOT clear modelFabric.
    expect(currentBot.modelFabric).toEqual({
      providerId: 'prov-1',
      modelId: 'deepseek-chat'
    })
  })

  it('clears stale modelFabric on direct bots.org.configureBot model/agent changes, forces session restart, and restores via rollback', async () => {
    const initialFabric = { providerId: 'prov-1', modelId: 'deepseek-chat' }
    const chief = makeBot('chief-1', 'Chief', { org: { role: 'chief', managerBotId: null } })
    let currentBot = makeBot('bot-worker', 'Worker', {
      agent: 'pelago-direct',
      modelFabric: initialFabric,
      chatSessionId: 'sess-worker-home'
    })
    const updateSpy = vi.fn(async (_id: string, patch: Record<string, unknown>) => {
      const next = { ...currentBot, ...patch } as Bot
      if (patch.modelFabric === null) {
        delete next.modelFabric
      }
      if (patch.launch === null) {
        delete next.launch
      }
      currentBot = next
      return currentBot
    })
    const recordedAudits: { beforeJson: string; afterJson: string; targetId: string }[] = []
    const runtime = {
      bots: {
        list: () => [chief, currentBot],
        update: updateSpy
      },
      pelagoOrg: {
        listDepartments: async () => [],
        onBotUnavailable: vi.fn(async () => {}),
        recordAudit: vi.fn(async (entry: { beforeJson: string; afterJson: string; targetId: string }) => {
          recordedAudits.push(entry)
          return { auditId: `audit-${recordedAudits.length}` }
        })
      },
      pelagoPipelines: {
        onBotUnavailable: vi.fn()
      }
    }

    // 1. Mode B autonomous bot caller switches pelago-direct (with modelFabric) -> claude + launch.model
    mocks.authorizePelagoGovernance.mockResolvedValueOnce({
      verdict: 'allow',
      actorKind: 'bot',
      actorBot: chief,
      authorizedByBotId: null,
      delegationId: null
    })
    await PELAGO_CONFIGURE_BOT_METHOD.handler(
      {
        botId: 'bot-worker',
        agent: 'claude',
        launch: { model: 'claude-sonnet-4-6' },
        reason: 'Switch to Claude Sonnet'
      } as never,
      { runtime } as never
    )
    expect(updateSpy).toHaveBeenCalledWith(
      'bot-worker',
      expect.objectContaining({
        agent: 'claude',
        launch: { model: 'claude-sonnet-4-6' },
        modelFabric: null
      })
    )
    expect(currentBot.modelFabric).toBeUndefined()
    expect(mocks.syncBotActiveSessionsAfterModelUpdate).toHaveBeenCalledWith(
      runtime,
      expect.objectContaining({ id: 'bot-worker', agent: 'claude' }),
      expect.objectContaining({
        routingSource: 'policy',
        routingReason: 'Switch to Claude Sonnet',
        preservePermissionMode: false,
        syncGroups: true,
        outgoingModelFabricActive: true,
        forceRestart: true
      })
    )
    const audit1 = recordedAudits[0]!
    expect(JSON.parse(audit1.beforeJson).modelFabric).toEqual(initialFabric)
    expect(JSON.parse(audit1.afterJson).modelFabric).toBeNull()

    // 2. 1-click rollback restores agent, launch, and modelFabric cleanly
    mocks.syncBotActiveSessionsAfterModelUpdate.mockClear()
    await rollbackBotConfigureAudit(
      runtime as never,
      { auditId: 'audit-1', targetId: 'bot-worker' } as never,
      JSON.parse(audit1.beforeJson),
      JSON.parse(audit1.afterJson)
    )
    expect(currentBot.agent).toBe('pelago-direct')
    expect(currentBot.modelFabric).toEqual(initialFabric)
    expect(mocks.syncBotActiveSessionsAfterModelUpdate).toHaveBeenCalledWith(
      runtime,
      expect.objectContaining({ id: 'bot-worker', agent: 'pelago-direct', modelFabric: initialFabric }),
      expect.objectContaining({
        forceRestart: true,
        syncGroups: true
      })
    )

    // 3. Direct owner launch.model update without agent change ALSO clears stale modelFabric and forces restart
    updateSpy.mockClear()
    mocks.syncBotActiveSessionsAfterModelUpdate.mockClear()
    mocks.authorizePelagoGovernance.mockResolvedValueOnce({
      verdict: 'allow',
      actorKind: 'owner',
      actorBot: null,
      authorizedByBotId: null,
      delegationId: null
    })
    const warning = { homeFailed: false, lookupFailed: false, groupFailures: 1, retryId: crypto.randomUUID() }
    mocks.syncBotActiveSessionsAfterModelUpdate.mockResolvedValueOnce({ warning })
    const result = await PELAGO_CONFIGURE_BOT_METHOD.handler(
      {
        botId: 'bot-worker',
        launch: { model: 'gpt-5' },
        reason: 'Direct launch model override'
      } as never,
      { runtime } as never
    )
    expect(result).toMatchObject({ modelSyncWarning: warning })
    expect(updateSpy).toHaveBeenCalledWith(
      'bot-worker',
      expect.objectContaining({
        launch: { model: 'gpt-5' },
        modelFabric: null
      })
    )
    expect(mocks.syncBotActiveSessionsAfterModelUpdate).toHaveBeenCalledWith(
      runtime,
      expect.objectContaining({ id: 'bot-worker' }),
      expect.objectContaining({
        routingSource: 'user',
        preservePermissionMode: true,
        outgoingModelFabricActive: true,
        forceRestart: true
      })
    )
  })

  it('shows the default model before and after in a dry run and in the request for approval', async () => {
    const chief = makeBot('chief-1', 'Chief', { org: { role: 'chief', managerBotId: null } })
    const worker = makeBot('bot-worker', 'Worker', {
      agent: 'claude',
      launch: { model: 'claude-haiku-4-5', options: { effort: 'high' } },
      launchByAgent: { codex: { model: 'gpt-kept' } }
    })
    const proposals: { summary: string; payloadJson: string }[] = []
    const runtime = {
      bots: { list: () => [chief, worker], update: vi.fn() },
      pelagoOrg: {
        createProposal: async (input: { summary: string; payloadJson: string }) => {
          proposals.push(input)
          return { proposalId: 'P-1' }
        }
      }
    }
    mocks.authorizePelagoGovernance.mockResolvedValue({
      verdict: 'propose',
      actorKind: 'bot',
      actorBot: chief,
      authorizedByBotId: null,
      delegationId: null
    })
    const configure = (change: Record<string, unknown>) =>
      PELAGO_CONFIGURE_BOT_METHOD.handler(
        { botId: 'bot-worker', ...change } as never,
        { runtime } as never
      ) as Promise<{ predictedEffect?: string; modelChange?: PelagoModelChange }>

    const launch = { model: 'claude-opus-4-6' }
    const dry = await configure({ launch, dryRun: true })
    expect(dry.predictedEffect).toBe('approval')
    expect(dry.modelChange?.before).toMatchObject({ agent: 'claude', model: 'claude-haiku-4-5', effort: 'high' })
    expect(dry.modelChange?.after).toMatchObject({ agent: 'claude', model: 'claude-opus-4-6' })
    // The change replaces the whole choice, so the effort goes too, and the reader sees it.
    expect(dry.modelChange?.summary).toBe(
      'Claude / claude-haiku-4-5 (economy, effort high) -> Claude / claude-opus-4-6 (frontier, effort not set)'
    )
    expect(proposals).toEqual([])

    await configure({ launch })
    expect(proposals[0]!.summary).toContain(dry.modelChange!.summary)
    expect(JSON.parse(proposals[0]!.payloadJson)).toMatchObject({ launch, modelChange: dry.modelChange })

    // Another agent brings back the model kept for it.
    expect((await configure({ agent: 'codex', dryRun: true })).modelChange?.after.model).toBe('gpt-kept')
    expect(await configure({ paused: true, dryRun: true })).not.toHaveProperty('modelChange')
    expect(runtime.bots.update).not.toHaveBeenCalled()
  })
})
