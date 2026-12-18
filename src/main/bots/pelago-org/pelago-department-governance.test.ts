import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type * as BotHomeModule from '../bot-home'

const deptTestMocks = vi.hoisted(() => ({
  botsRootOverride: null as string | null,
  vaultEntries: [] as {
    id: string
    label: string
    category: 'dev_service'
    serviceName: string
    loginIdentifier: string
    url: string | null
    notesNonSecret: string | null
    tags: string[]
    visibility: 'owner_only' | 'departments' | 'bots'
    authorizedDepartmentIds: string[]
    authorizedBotIds: string[]
    hasSecret: boolean
    hasSecondarySecret: boolean
    hasRecoveryNotes: boolean
    createdAt: number
    updatedAt: number
  }[]
}))

vi.mock('./pelago-department-channel-sync', () => ({
  syncAffectedPelagoDepartmentChannels: vi.fn(async () => {}),
  syncPelagoDepartmentChannel: vi.fn(async () => ({
    status: 'skipped',
    groupId: null,
    memberCount: 0
  }))
}))
vi.mock('../bot-home', async () => {
  const actual = await vi.importActual<typeof BotHomeModule>('../bot-home')
  return {
    ...actual,
    botsRootFolder: () => deptTestMocks.botsRootOverride ?? actual.botsRootFolder()
  }
})
vi.mock('../pelago-vault/pelago-credential-vault-store', () => ({
  getHostPelagoCredentialVaultStore: () => ({
    listEntries: async () => ({
      available: true,
      protection: { kind: 'os-keychain' },
      entries: deptTestMocks.vaultEntries.map((e) => ({
        ...e,
        authorizedDepartmentIds: [...e.authorizedDepartmentIds],
        authorizedBotIds: [...e.authorizedBotIds]
      }))
    }),
    pruneDeletedDepartmentAcl: async (deptId: string) => {
      let touched = 0
      for (const entry of deptTestMocks.vaultEntries) {
        if (entry.authorizedDepartmentIds.includes(deptId)) {
          entry.authorizedDepartmentIds = entry.authorizedDepartmentIds.filter((id) => id !== deptId)
          if (entry.visibility === 'departments' && entry.authorizedDepartmentIds.length === 0) {
            entry.visibility = 'owner_only'
          }
          touched += 1
        }
      }
      return touched
    },
    upsertEntry: async (input: {
      id?: string
      visibility?: 'owner_only' | 'departments' | 'bots'
      authorizedDepartmentIds?: string[]
    }) => {
      const target = deptTestMocks.vaultEntries.find((e) => e.id === input.id)!
      target.visibility = input.visibility ?? target.visibility
      target.authorizedDepartmentIds = [...(input.authorizedDepartmentIds ?? [])]
      return target
    }
  })
}))

import { applyDepartmentUpsert } from './pelago-department-governance'
import { readPelagoDepartmentMemory, writePelagoDepartmentMemory } from './pelago-department-memory'
import { applyDepartmentDelete } from './pelago-department-mutations'
import { rollbackDepartmentAudit } from './pelago-department-rollback'

const tempDirs: string[] = []
afterEach(() => {
  deptTestMocks.botsRootOverride = null
  deptTestMocks.vaultEntries = []
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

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

  it('snapshots and cleans department MEMORY.md + vault ACL on delete and restores both on rollback (P1-25c)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-dept-del-rb-'))
    tempDirs.push(dir)
    deptTestMocks.botsRootOverride = dir

    const dept = makeDept({ deptId: 'dept-fin', name: 'Finance' })
    await writePelagoDepartmentMemory('dept-fin', '- Close books on day 3\n')
    deptTestMocks.vaultEntries = [
      {
        id: 'vault-1',
        label: 'ERP Portal',
        category: 'dev_service',
        serviceName: 'NetSuite',
        loginIdentifier: 'fin@acme.io',
        url: 'https://erp.acme.io',
        notesNonSecret: null,
        tags: [],
        visibility: 'departments',
        authorizedDepartmentIds: ['dept-fin'],
        authorizedBotIds: [],
        hasSecret: true,
        hasSecondarySecret: false,
        hasRecoveryNotes: false,
        createdAt: 1,
        updatedAt: 1
      }
    ]
    const depts = new Map<string, PelagoDepartmentRecord>([['dept-fin', dept]])
    const runtime = {
      bots: { enabled: () => false, list: () => [], update: vi.fn() },
      pelagoOrg: {
        getDepartment: async (id: string) => depts.get(id) ?? null,
        listDepartments: async () => [...depts.values()],
        deleteDepartment: async (id: string) => {
          const prev = depts.get(id) ?? null
          depts.delete(id)
          return { deleted: prev, promotedChildIds: [] }
        },
        upsertDepartment: async (input: PelagoDepartmentRecord) => {
          depts.set(input.deptId, input)
          return input
        },
        getGroupMeta: async () => null
      }
    }

    const delRes = await applyDepartmentDelete(runtime as never, 'dept-fin', false)
    // Disk memory must be removed so recreating dept-fin slug never inherits stale memory!
    expect(await readPelagoDepartmentMemory('dept-fin')).toBe('')
    // Vault ACL must have been pruned and downgraded to owner_only!
    expect(deptTestMocks.vaultEntries[0]?.authorizedDepartmentIds).toEqual([])
    expect(deptTestMocks.vaultEntries[0]?.visibility).toBe('owner_only')
    // Snapshot captured both memory and vault ACL!
    expect(delRes.before.departmentMemory).toBe('- Close books on day 3\n')
    expect(delRes.before.vaultAclSnapshots).toEqual([
      { entryId: 'vault-1', visibility: 'departments', authorizedDepartmentIds: ['dept-fin'] }
    ])

    await rollbackDepartmentAudit(
      runtime as never,
      {
        auditId: 'aud-dept-del',
        createdAt: 1,
        actorKind: 'owner',
        actorBotId: null,
        actorBotName: null,
        authorizedByBotId: null,
        delegationId: null,
        action: 'department.delete',
        targetId: 'dept-fin',
        summary: 'Deleted Finance',
        reason: null,
        beforeJson: JSON.stringify(delRes.before),
        afterJson: null,
        rolledBackAt: null
      },
      delRes.before
    )

    expect(depts.get('dept-fin')?.name).toBe('Finance')
    expect(await readPelagoDepartmentMemory('dept-fin')).toBe('- Close books on day 3\n')
    expect(deptTestMocks.vaultEntries[0]?.visibility).toBe('departments')
    expect(deptTestMocks.vaultEntries[0]?.authorizedDepartmentIds).toEqual(['dept-fin'])
  })

  it('rejects assigning a Chief bot as department headBotId (P1 B-06)', async () => {
    const bots: Bot[] = [
      makeBot('chief-1', '幕僚长', {
        role: 'chief',
        departmentId: null,
        managerBotId: null
      })
    ]
    const runtime = {
      bots: { enabled: () => false, list: () => bots, update: vi.fn() },
      pelagoOrg: {
        listDepartments: async () => [],
        getDepartment: async () => null,
        upsertDepartment: vi.fn()
      }
    }

    await expect(
      applyDepartmentUpsert(runtime as never, {
        name: 'Engineering',
        headBotId: 'chief-1'
      })
    ).rejects.toThrow(/Cannot assign Chief/i)
    expect(runtime.pelagoOrg.upsertDepartment).not.toHaveBeenCalled()
  })
})
