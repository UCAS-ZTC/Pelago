import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { isManagedModelFabricAgent } from '../../shared/model-fabric/model-fabric-harness-capabilities'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const mocks = vi.hoisted(() => ({
  switchProvider: vi.fn(),
  getRecord: vi.fn(),
  listGroups: vi.fn(),
  readZtcSharedDefaults: vi.fn(async () => ({ governancePolicy: 'balanced' })),
  linkBotOwnSkills: vi.fn(async () => undefined),
  syncZtcSharedSkillsForBot: vi.fn(async () => undefined),
  showBotSessionTab: vi.fn(async () => undefined)
}))

vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    deps: {
      store: {
        getRecord: (id: string) => mocks.getRecord(id),
        isSessionTabVisible: () => false
      }
    },
    mutations: {
      switchProvider: (caller: unknown, params: unknown) => mocks.switchProvider(caller, params)
    }
  })
}))

vi.mock('./bot-group-runtime', () => ({
  runtimeBotGroups: () => ({
    store: { list: () => mocks.listGroups() }
  })
}))

vi.mock('./ztc-shared/ztc-shared-defaults-and-skills', () => ({
  readZtcSharedDefaults: () => mocks.readZtcSharedDefaults(),
  syncZtcSharedSkillsForBot: () => mocks.syncZtcSharedSkillsForBot()
}))

vi.mock('./bot-own-skills', () => ({
  linkBotOwnSkills: () => mocks.linkBotOwnSkills()
}))

vi.mock('./bot-session-tab-show', () => ({
  showBotSessionTab: () => mocks.showBotSessionTab()
}))

import {
  syncBotActiveSessionsAfterModelUpdate,
  syncBotAfterOwnerModelUpdate
} from './pelago-bot-provider-switch'

function makeBot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: 'bot-1',
    name: 'Scout',
    hostId: 'local',
    folder: 'scout',
    folderWorkspaceId: 'fw-scout',
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: 'sess-home',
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

function makeRecord(sessionId: string, overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  return {
    schemaVersion: 2,
    sessionId,
    provider: 'pelago-direct',
    location: { executionHostId: 'local', workspaceId: 'fw-scout', wslDistro: null },
    launchDirectory: '/tmp/scout',
    accountHome: { variable: 'PELAGO_DIRECT_HOME', path: '/tmp/direct' },
    providerHandleChain: [],
    lease: { runtimeFence: 3, ownerProcess: null, claimStatus: 'released', provenHandleLinkId: null },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  } as unknown as AgentSessionRecord
}

function makeRuntime(bot: Bot): OrcaRuntimeService {
  return {
    bots: { list: () => [bot] },
    requireStore: () => ({ getSettings: () => ({}) }),
    resolveStructuredAgentAccountHome: async () => ({ variable: 'HOME', path: '/tmp/home' })
  } as unknown as OrcaRuntimeService
}

describe('pelago-bot-provider-switch BotGroup modelFabric propagation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.listGroups.mockReturnValue([
      {
        id: 'grp-1',
        members: [{ botId: 'bot-1', sessionId: 'sess-group-1' }],
        threads: [{ members: [{ botId: 'bot-1', sessionId: 'sess-group-thread-1' }] }]
      }
    ])
    mocks.switchProvider.mockImplementation(async (_caller, params: Record<string, unknown>) => {
      const agent = String(params.agent)
      if (params.modelFabric && !isManagedModelFabricAgent(agent as never)) {
        return {
          ok: false,
          refusal: {
            code: 'agent_session_operation_invalid',
            message: `${agent} does not support managed Model Routing Center routing.`
          }
        }
      }
      return {
        ok: true,
        value: { agent, applied: 'immediate', options: (params.options as Record<string, string>) ?? {} }
      }
    })
  })

  it('(a) clears group session record.modelFabric when switching from pelago-direct to a native-only agent', async () => {
    const prevFabric = { providerId: 'openai', modelId: 'gpt-4o' }
    const previous = makeBot({ agent: 'pelago-direct', modelFabric: prevFabric })
    const updated = makeBot({ agent: 'antigravity', modelFabric: undefined })
    const records: Record<string, AgentSessionRecord> = {
      'sess-home': makeRecord('sess-home', { modelFabric: prevFabric }),
      'sess-group-1': makeRecord('sess-group-1', { modelFabric: prevFabric }),
      'sess-group-thread-1': makeRecord('sess-group-thread-1', { modelFabric: prevFabric })
    }
    mocks.getRecord.mockImplementation((id: string) => records[id])

    await syncBotAfterOwnerModelUpdate(makeRuntime(updated), previous, updated, {
      agent: true,
      modelFabric: true
    })

    expect(mocks.switchProvider).toHaveBeenCalledTimes(3)
    for (const [, params] of mocks.switchProvider.mock.calls) {
      const p = params as Record<string, unknown>
      expect(p.agent).toBe('antigravity')
      // Must NOT forward stale `record.modelFabric` via `'preserve'`; clearing lets native-only agent succeed.
      expect(p.modelFabric).toBeUndefined()
      expect(p.outgoingModelFabricActive).toBe(true)
      expect(p.replaceOptions).toBe(true)
    }
  })

  it('(b) propagates updated bot.modelFabric to BotGroup member sessions instead of freezing old record.modelFabric', async () => {
    const oldFabric = { providerId: 'openai', modelId: 'gpt-4o' }
    const newFabric = { providerId: 'deepseek', modelId: 'deepseek-chat' }
    const previous = makeBot({ agent: 'pelago-direct', modelFabric: oldFabric })
    const updated = makeBot({ agent: 'pelago-direct', modelFabric: newFabric })
    const records: Record<string, AgentSessionRecord> = {
      'sess-home': makeRecord('sess-home', { modelFabric: oldFabric }),
      'sess-group-1': makeRecord('sess-group-1', { modelFabric: oldFabric }),
      'sess-group-thread-1': makeRecord('sess-group-thread-1', { modelFabric: oldFabric })
    }
    mocks.getRecord.mockImplementation((id: string) => records[id])

    await syncBotAfterOwnerModelUpdate(makeRuntime(updated), previous, updated, {
      modelFabric: true
    })

    expect(mocks.switchProvider).toHaveBeenCalledTimes(3)
    for (const [, params] of mocks.switchProvider.mock.calls) {
      const p = params as Record<string, unknown>
      expect(p.agent).toBe('pelago-direct')
      // Clearing `modelFabric` (undefined) with `forceRestart: true` makes every session inherit new `bot.modelFabric`.
      expect(p.modelFabric).toBeUndefined()
      expect(p.forceRestart).toBe(true)
      expect(p.outgoingModelFabricActive).toBe(true)
      expect(p.replaceOptions).toBe(true)
    }
  })

  it('preserves session-level record.modelFabric on Home and BotGroup sessions for pure launch/effort tweaks', async () => {
    const sessionOverride = { providerId: 'deepseek', modelId: 'deepseek-reasoner' }
    const bot = makeBot({
      agent: 'pelago-direct',
      modelFabric: { providerId: 'openai', modelId: 'gpt-4o' },
      launch: { options: { effort: 'high' } }
    })
    const records: Record<string, AgentSessionRecord> = {
      'sess-home': makeRecord('sess-home', { modelFabric: sessionOverride }),
      'sess-group-1': makeRecord('sess-group-1', { modelFabric: sessionOverride }),
      'sess-group-thread-1': makeRecord('sess-group-thread-1', { modelFabric: sessionOverride })
    }
    mocks.getRecord.mockImplementation((id: string) => records[id])

    const summary = await syncBotActiveSessionsAfterModelUpdate(makeRuntime(bot), bot, {
      routingSource: 'user',
      preserveHomeModelFabric: true,
      syncGroups: true
    })

    expect(summary).toEqual({ home: 'immediate', groupSessionsSwitched: 2, groupSessionsFailed: 0 })
    for (const [, params] of mocks.switchProvider.mock.calls) {
      const p = params as Record<string, unknown>
      expect(p.modelFabric).toEqual(sessionOverride)
      expect(p.forceRestart).toBeUndefined()
    }
  })
})
