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

  it('preserves manually invited collaborators (e.g. Chief & peer-dept bot) when a new bot joins the department (V22-05)', async () => {
    const dept = makeDept({
      deptId: 'dept-eng',
      name: '产研中心',
      headBotId: 'lead-1',
      linkedGroupId: 'grp-eng'
    })
    const chief = {
      id: 'chief-1',
      name: '工程幕僚长',
      hostId: 'local',
      agent: 'pelago-direct',
      org: { role: 'chief', departmentId: null }
    } as unknown as Bot
    const peer = makeBot('peer-ops', 'Ops Lead', 'dept-ops')
    const bots = [
      chief,
      peer,
      makeBot('lead-1', 'Alice', 'dept-eng'),
      makeBot('dev-1', 'Bob', 'dept-eng'),
      makeBot('dev-2', 'Carol', 'dept-eng')
    ]
    mocks.groups = [
      {
        id: 'grp-eng',
        name: '产研中心',
        hostId: 'local',
        revision: 3,
        members: [
          { botId: 'lead-1', sessionId: 's-lead' },
          { botId: 'dev-1', sessionId: 's-dev1' },
          { botId: 'chief-1', sessionId: 's-chief' },
          { botId: 'peer-ops', sessionId: 's-peer' }
        ],
        replyMode: { kind: 'bot', botId: 'lead-1' }
      } as unknown as BotGroup
    ]
    mocks.updateGroup.mockResolvedValue({})
    const upsertGroupMeta = vi.fn(async () => ({}))
    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        listDepartments: async () => [dept],
        getDepartment: async () => dept,
        getGroupMeta: async () => ({
          groupId: 'grp-eng',
          leaderBotId: 'lead-1',
          syncedDeptBotIds: ['lead-1', 'dev-1']
        }),
        upsertDepartment: vi.fn(async () => dept),
        upsertGroupMeta
      }
    }

    const res = await syncPelagoDepartmentChannel(runtime as never, dept)
    expect(res.status).toBe('synced')
    expect(res.memberCount).toBe(5)
    expect(mocks.updateGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-eng',
        botIds: ['lead-1', 'dev-1', 'dev-2', 'chief-1', 'peer-ops']
      })
    )
    expect(upsertGroupMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-eng',
        syncedDeptBotIds: ['lead-1', 'dev-1', 'dev-2']
      })
    )
  })

  it('treats non-subtree bots on legacy channels (missing syncedDeptBotIds) as manually invited collaborators (V22-05)', async () => {
    const dept = makeDept({
      deptId: 'dept-eng',
      name: '产研中心',
      headBotId: 'lead-1',
      linkedGroupId: 'grp-legacy'
    })
    const chief = {
      id: 'chief-1',
      name: '工程幕僚长',
      hostId: 'local',
      agent: 'pelago-direct',
      org: { role: 'chief', departmentId: null }
    } as unknown as Bot
    const bots = [
      chief,
      makeBot('lead-1', 'Alice', 'dept-eng'),
      makeBot('dev-1', 'Bob', 'dept-eng')
    ]
    mocks.groups = [
      {
        id: 'grp-legacy',
        name: '产研中心',
        hostId: 'local',
        revision: 1,
        members: [
          { botId: 'lead-1', sessionId: 's-lead' },
          { botId: 'chief-1', sessionId: 's-chief' }
        ],
        replyMode: { kind: 'bot', botId: 'lead-1' }
      } as unknown as BotGroup
    ]
    mocks.updateGroup.mockResolvedValue({})
    const upsertGroupMeta = vi.fn(async () => ({}))
    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        listDepartments: async () => [dept],
        getDepartment: async () => dept,
        getGroupMeta: async () => ({
          groupId: 'grp-legacy',
          leaderBotId: 'lead-1'
        }),
        upsertDepartment: vi.fn(async () => dept),
        upsertGroupMeta
      }
    }

    await syncPelagoDepartmentChannel(runtime as never, dept)
    expect(mocks.updateGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-legacy',
        botIds: ['lead-1', 'dev-1', 'chief-1']
      })
    )
    expect(upsertGroupMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-legacy',
        syncedDeptBotIds: ['lead-1', 'dev-1']
      })
    )
  })

  it('cleanly removes a previously synced department bot that left the department while keeping invited collaborators (V22-05)', async () => {
    const dept = makeDept({
      deptId: 'dept-eng',
      name: '产研中心',
      headBotId: 'lead-1',
      linkedGroupId: 'grp-eng'
    })
    const chief = {
      id: 'chief-1',
      name: '工程幕僚长',
      hostId: 'local',
      agent: 'pelago-direct',
      org: { role: 'chief', departmentId: null }
    } as unknown as Bot
    // dev-1 moved to dept-ops; it must be removed because it was in syncedDeptBotIds!
    const bots = [
      chief,
      makeBot('lead-1', 'Alice', 'dept-eng'),
      makeBot('dev-1', 'Bob', 'dept-ops'),
      makeBot('dev-2', 'Carol', 'dept-eng')
    ]
    mocks.groups = [
      {
        id: 'grp-eng',
        name: '产研中心',
        hostId: 'local',
        revision: 4,
        members: [
          { botId: 'lead-1', sessionId: 's-lead' },
          { botId: 'dev-1', sessionId: 's-dev1' },
          { botId: 'dev-2', sessionId: 's-dev2' },
          { botId: 'chief-1', sessionId: 's-chief' }
        ],
        replyMode: { kind: 'bot', botId: 'lead-1' }
      } as unknown as BotGroup
    ]
    mocks.updateGroup.mockResolvedValue({})
    const upsertGroupMeta = vi.fn(async () => ({}))
    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        listDepartments: async () => [dept],
        getDepartment: async () => dept,
        getGroupMeta: async () => ({
          groupId: 'grp-eng',
          leaderBotId: 'lead-1',
          syncedDeptBotIds: ['lead-1', 'dev-1', 'dev-2']
        }),
        upsertDepartment: vi.fn(async () => dept),
        upsertGroupMeta
      }
    }

    const res = await syncPelagoDepartmentChannel(runtime as never, dept)
    expect(res.status).toBe('synced')
    expect(res.memberCount).toBe(3)
    expect(mocks.updateGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-eng',
        botIds: ['lead-1', 'dev-2', 'chief-1']
      })
    )
    expect(upsertGroupMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-eng',
        syncedDeptBotIds: ['lead-1', 'dev-2']
      })
    )
  })

  it('prunes a deleted bot on sync even if it was manually invited (V22-05)', async () => {
    const dept = makeDept({
      deptId: 'dept-eng',
      name: '产研中心',
      headBotId: 'lead-1',
      linkedGroupId: 'grp-eng'
    })
    // ghost-guest is no longer in bots (deleted); chief-1 is still alive.
    const chief = {
      id: 'chief-1',
      name: '工程幕僚长',
      hostId: 'local',
      agent: 'pelago-direct',
      org: { role: 'chief', departmentId: null }
    } as unknown as Bot
    const bots = [chief, makeBot('lead-1', 'Alice', 'dept-eng')]
    mocks.groups = [
      {
        id: 'grp-eng',
        name: '产研中心',
        hostId: 'local',
        revision: 5,
        members: [
          { botId: 'lead-1', sessionId: 's-lead' },
          { botId: 'chief-1', sessionId: 's-chief' },
          { botId: 'ghost-guest', sessionId: 's-ghost' }
        ],
        replyMode: { kind: 'bot', botId: 'lead-1' }
      } as unknown as BotGroup
    ]
    mocks.updateGroup.mockResolvedValue({})
    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        listDepartments: async () => [dept],
        getDepartment: async () => dept,
        getGroupMeta: async () => ({
          groupId: 'grp-eng',
          leaderBotId: 'lead-1',
          syncedDeptBotIds: ['lead-1']
        }),
        upsertDepartment: vi.fn(async () => dept),
        upsertGroupMeta: vi.fn(async () => ({}))
      }
    }

    await syncPelagoDepartmentChannel(runtime as never, dept)
    expect(mocks.updateGroup).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-eng',
        botIds: ['lead-1', 'chief-1']
      })
    )
  })

  it('auto-includes active Chief in newly created top-level division War Room and defaults replyMode to Chief when no division head exists (P2-1)', async () => {
    const division = makeDept({
      deptId: 'bp-studio-eng',
      name: 'Product & Engineering',
      kind: 'division',
      parentDeptId: null,
      headBotId: null,
      linkedGroupId: null
    })
    const feSquad = makeDept({
      deptId: 'bp-studio-fe',
      name: 'Frontend Squad',
      kind: 'squad',
      parentDeptId: 'bp-studio-eng',
      headBotId: 'bot-builder',
      linkedGroupId: null
    })
    const chief = {
      id: 'chief-1',
      name: 'Engineering Chief',
      hostId: 'local',
      agent: 'pelago-direct',
      paused: false,
      org: { role: 'chief', departmentId: null }
    } as unknown as Bot
    const bots = [
      chief,
      makeBot('bot-builder', 'Product Builder', 'bp-studio-fe'),
      makeBot('bot-ui', 'UI Engineer', 'bp-studio-fe')
    ]
    mocks.createGroup.mockImplementation(async (input: { name: string; botIds: string[] }) => {
      const created: BotGroup = {
        id: 'grp-div',
        name: input.name,
        hostId: 'local',
        revision: 1,
        members: input.botIds.map((botId) => ({ botId, sessionId: `s-${botId}` })),
        replyMode: { kind: 'bot', botId: input.botIds[0]! }
      } as unknown as BotGroup
      mocks.groups.push(created)
      return created
    })
    const upsertGroupMeta = vi.fn(async () => ({}))
    const runtime = {
      bots: { enabled: () => true, list: () => bots },
      pelagoOrg: {
        listDepartments: async () => [division, feSquad],
        getDepartment: async (id: string) => (id === 'bp-studio-eng' ? division : feSquad),
        getGroupMeta: async () => null,
        upsertDepartment: vi.fn(async () => division),
        upsertGroupMeta
      }
    }

    const res = await syncPelagoDepartmentChannel(runtime as never, division)
    expect(res.status).toBe('created')
    expect(res.memberCount).toBe(3)
    expect(mocks.createGroup).toHaveBeenCalledWith({
      name: 'Product & Engineering',
      botIds: ['chief-1', 'bot-builder', 'bot-ui']
    })
    expect(upsertGroupMeta).toHaveBeenCalledWith(
      expect.objectContaining({
        groupId: 'grp-div',
        syncedDeptBotIds: ['bot-builder', 'bot-ui']
      })
    )
  })
})
