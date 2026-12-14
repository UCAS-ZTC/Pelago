import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'

vi.mock('./pelago-department-channel-sync', () => ({
  syncAffectedPelagoDepartmentChannels: vi.fn(async () => {}),
  syncPelagoDepartmentChannel: vi.fn(async () => ({
    status: 'skipped',
    groupId: null,
    memberCount: 0
  }))
}))

import { applyDepartmentUpsert } from './pelago-department-governance'

function makeBot(id: string, name: string, org: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    agent: 'pelago-direct',
    folderWorkspaceId: `fw-${id}`,
    org
  } as unknown as Bot
}

function makeDept(overrides: Partial<PelagoDepartmentRecord> = {}): PelagoDepartmentRecord {
  return {
    deptId: 'dept-eng',
    name: 'Engineering',
    kind: 'department',
    kindLabel: null,
    parentDeptId: null,
    headBotId: null,
    linkedGroupId: null,
    autoSyncChannel: false,
    charter: null,
    accentToken: 'primary',
    sortOrder: 0,
    modelPolicy: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

describe('applyDepartmentUpsert headBotId managerBotId preservation (BUG-H4)', () => {
  it('preserves explicit non-conflicting managerBotId on head bot when promoteHeadToLead is false', async () => {
    const bots: Bot[] = [
      makeBot('chief-1', 'Chief', {
        role: 'chief',
        title: 'Chief',
        departmentId: null,
        managerBotId: null
      }),
      makeBot('lead-1', 'Alice Lead', {
        role: 'lead',
        title: 'Eng Lead',
        department: 'Engineering',
        departmentId: 'dept-eng',
        managerBotId: 'chief-1'
      })
    ]
    const dept = makeDept({ deptId: 'dept-eng', headBotId: null })
    const updateMock = vi.fn(async (id: string, patch: { org?: Bot['org'] }) => {
      const target = bots.find((b) => b.id === id)!
      target.org = patch.org
      return target
    })
    let savedDept = dept
    const runtime = {
      bots: { enabled: () => false, list: () => bots, update: updateMock },
      pelagoOrg: {
        listDepartments: async () => [savedDept],
        getDepartment: async () => savedDept,
        upsertDepartment: async (input: { headBotId?: string | null }) => {
          savedDept = { ...dept, headBotId: input.headBotId ?? null }
          return savedDept
        }
      }
    }

    await applyDepartmentUpsert(runtime as never, {
      deptId: 'dept-eng',
      name: 'Engineering',
      headBotId: 'lead-1',
      promoteHeadToLead: false
    })

    // Alice already had role: lead, departmentId: dept-eng, and non-conflicting managerBotId: chief-1 -> NOT wiped!
    expect(updateMock).not.toHaveBeenCalled()
    expect(bots.find((b) => b.id === 'lead-1')?.org?.managerBotId).toBe('chief-1')
  })

  it('clears head bot managerBotId when keeping it would create a reporting cycle with a department subordinate', async () => {
    const bots: Bot[] = [
      makeBot('lead-1', 'Alice', {
        role: 'lead',
        department: 'Engineering',
        departmentId: 'dept-eng',
        managerBotId: 'member-1'
      }),
      makeBot('member-1', 'Bob', {
        role: 'member',
        department: 'Engineering',
        departmentId: 'dept-eng',
        managerBotId: null
      })
    ]
    const dept = makeDept({ deptId: 'dept-eng', headBotId: null })
    const updateMock = vi.fn(async (id: string, patch: { org?: Bot['org'] }) => {
      const target = bots.find((b) => b.id === id)!
      target.org = patch.org
      return target
    })
    let savedDept = dept
    const runtime = {
      bots: { enabled: () => false, list: () => bots, update: updateMock },
      pelagoOrg: {
        listDepartments: async () => [savedDept],
        getDepartment: async () => savedDept,
        upsertDepartment: async (input: { headBotId?: string | null }) => {
          savedDept = { ...dept, headBotId: input.headBotId ?? null }
          return savedDept
        }
      }
    }

    await applyDepartmentUpsert(runtime as never, {
      deptId: 'dept-eng',
      name: 'Engineering',
      headBotId: 'lead-1',
      promoteHeadToLead: false
    })

    expect(updateMock).toHaveBeenCalledWith(
      'lead-1',
      expect.objectContaining({
        org: expect.objectContaining({ managerBotId: null })
      })
    )
  })
})
