import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'

const mocks = vi.hoisted(() => ({
  chiefGroupTriage: true,
  groups: [] as BotGroup[],
  createGroup: vi.fn(),
  updateGroup: vi.fn()
}))

vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', () => ({
  readZtcSharedDefaults: async () => ({ chiefGroupTriage: mocks.chiefGroupTriage })
}))
vi.mock('../bot-group-runtime', () => ({
  runtimeBotGroups: () => ({
    store: { listing: () => mocks.groups },
    create: (...args: unknown[]) => mocks.createGroup(...args),
    update: (...args: unknown[]) => mocks.updateGroup(...args)
  })
}))

import {
  syncAffectedPelagoDepartmentChannels,
  syncPelagoDepartmentChannel
} from './pelago-department-channel-sync'

function makeBot(id: string, name: string, deptId: string): Bot {
  return {
    id,
    name,
    hostId: 'local',
    agent: 'pelago-direct',
    org: { role: 'member', departmentId: deptId }
  } as unknown as Bot
}

function makeDept(overrides: Partial<PelagoDepartmentRecord> = {}): PelagoDepartmentRecord {
  return {
    deptId: 'dept-eng',
    name: 'Engineering',
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: 'lead-1',
    linkedGroupId: null,
    autoSyncChannel: true,
    charter: 'Build things',
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('syncPelagoDepartmentChannel default replyMode (P1 B-08)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.chiefGroupTriage = true
    mocks.groups = []
  })

  it('defaults newly created department channels to the department head when leader-first triage is on', async () => {
    const dept = makeDept({ headBotId: 'lead-1' })
    const bots = [makeBot('lead-1', 'Alice', 'dept-eng'), makeBot('dev-1', 'Bob', 'dept-eng')]
    mocks.createGroup.mockImplementation(async (input: { name: string; botIds: string[] }) => {
      const created: BotGroup = {
        id: 'grp-1',
        name: input.name,
        hostId: 'local',
        revision: 1,
        folderWorkspaceId: 'fw-grp-1',
        members: input.botIds.map((botId) => ({ botId, sessionId: `s-${botId}` })),
        replyMode: { kind: 'bot', botId: input.botIds[0]! },
        createdAt: 1
      } as unknown as BotGroup
      mocks.groups.push(created)
      return created
    })

    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        getDepartment: async () => dept,
        getGroupMeta: async () => null,
        upsertDepartment: vi.fn(async () => dept),
        upsertGroupMeta: vi.fn(async () => ({}))
      }
    }

    const res = await syncPelagoDepartmentChannel(runtime as never, dept)
    expect(res.status).toBe('created')
    // Must keep { kind: 'bot', botId: 'lead-1' } rather than overwriting to { kind: 'all' }.
    expect(mocks.updateGroup).not.toHaveBeenCalled()
    expect(mocks.groups[0]?.replyMode).toEqual({ kind: 'bot', botId: 'lead-1' })
  })

  it('falls back to replyMode all when chiefGroupTriage is disabled', async () => {
    mocks.chiefGroupTriage = false
    const dept = makeDept({ headBotId: 'lead-1' })
    const bots = [makeBot('lead-1', 'Alice', 'dept-eng'), makeBot('dev-1', 'Bob', 'dept-eng')]
    mocks.createGroup.mockResolvedValue({
      id: 'grp-2',
      name: 'Engineering',
      hostId: 'local',
      revision: 1,
      members: [
        { botId: 'lead-1', sessionId: 's-1' },
        { botId: 'dev-1', sessionId: 's-2' }
      ],
      replyMode: { kind: 'bot', botId: 'lead-1' }
    })
    mocks.updateGroup.mockResolvedValue({})

    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        getDepartment: async () => dept,
        getGroupMeta: async () => null,
        upsertDepartment: vi.fn(async () => dept),
        upsertGroupMeta: vi.fn(async () => ({}))
      }
    }

    await syncPelagoDepartmentChannel(runtime as never, dept)
    expect(mocks.updateGroup).toHaveBeenCalledWith({
      groupId: 'grp-2',
      revision: 1,
      replyMode: { kind: 'all' }
    })
  })

  it('aligns an existing all-reply department channel to the newly appointed headBotId', async () => {
    const dept = makeDept({ headBotId: 'lead-1', linkedGroupId: 'grp-existing' })
    const bots = [makeBot('lead-1', 'Alice', 'dept-eng'), makeBot('dev-1', 'Bob', 'dept-eng')]
    mocks.groups = [
      {
        id: 'grp-existing',
        name: 'Engineering',
        hostId: 'local',
        revision: 2,
        members: [
          { botId: 'lead-1', sessionId: 's-1' },
          { botId: 'dev-1', sessionId: 's-2' }
        ],
        replyMode: { kind: 'all' }
      } as unknown as BotGroup
    ]
    mocks.updateGroup.mockResolvedValue({})

    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        getDepartment: async () => dept,
        getGroupMeta: async () => ({ groupId: 'grp-existing', leaderBotId: null }),
        upsertDepartment: vi.fn(async () => dept),
        upsertGroupMeta: vi.fn(async () => ({}))
      }
    }

    await syncPelagoDepartmentChannel(runtime as never, dept)
    expect(mocks.updateGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-existing',
        revision: 2,
        replyMode: { kind: 'bot', botId: 'lead-1' }
      })
    )
  })

  it('collects subtree bots from descendant squads so top-level divisions auto-sync channels cleanly (G-07)', async () => {
    const division = makeDept({
      deptId: 'dept-product-eng',
      name: '产研中心',
      kind: 'division',
      headBotId: null,
      autoSyncChannel: true
    })
    const feSquad = makeDept({
      deptId: 'dept-fe',
      name: '前端组',
      kind: 'squad',
      parentDeptId: 'dept-product-eng',
      headBotId: 'bot-fe',
      autoSyncChannel: true
    })
    const beSquad = makeDept({
      deptId: 'dept-be',
      name: '后端组',
      kind: 'squad',
      parentDeptId: 'dept-product-eng',
      headBotId: 'bot-be',
      autoSyncChannel: true
    })
    const allDepts = [division, feSquad, beSquad]
    const bots = [makeBot('bot-fe', 'FE', 'dept-fe'), makeBot('bot-be', 'BE', 'dept-be')]
    mocks.createGroup.mockImplementation(async (input: { name: string; botIds: string[] }) => {
      const created: BotGroup = {
        id: `grp-${input.name}`,
        name: input.name,
        hostId: 'local',
        revision: 1,
        members: input.botIds.map((botId) => ({ botId, sessionId: `s-${botId}` })),
        replyMode: { kind: 'all' }
      } as unknown as BotGroup
      mocks.groups.push(created)
      return created
    })

    const deptById = new Map(allDepts.map((d) => [d.deptId, d]))
    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        listDepartments: async () => [...deptById.values()],
        getDepartment: async (id: string) => deptById.get(id) ?? null,
        getGroupMeta: async () => null,
        upsertDepartment: vi.fn(async (patch: Partial<PelagoDepartmentRecord> & { deptId: string }) => {
          const updated = { ...deptById.get(patch.deptId)!, ...patch }
          deptById.set(patch.deptId, updated)
          return updated
        }),
        upsertGroupMeta: vi.fn(async () => ({}))
      }
    }

    const res = await syncPelagoDepartmentChannel(runtime as never, division)
    expect(res.status).toBe('created')
    expect(res.memberCount).toBe(2)
    expect(mocks.createGroup).toHaveBeenCalledWith({
      name: '产研中心',
      botIds: ['bot-fe', 'bot-be']
    })

    // Assigning a new bot into a child squad and calling syncAffectedPelagoDepartmentChannels must also sync ancestor division.
    bots.push(makeBot('bot-qa', 'QA', 'dept-fe'))
    mocks.updateGroup.mockResolvedValue({})
    await syncAffectedPelagoDepartmentChannels(runtime as never, ['dept-fe'])
    expect(mocks.updateGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-产研中心',
        botIds: ['bot-fe', 'bot-qa', 'bot-be']
      })
    )
  })
})
