import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  applyDepartmentMemberAssign: vi.fn()
}))

vi.mock('../../../bots/pelago-org/pelago-department-mutations', () => ({
  applyDepartmentMemberAssign: (...args: unknown[]) => mocks.applyDepartmentMemberAssign(...args)
}))

// Its list of deleted bots lies in the real home folder.
vi.mock('./bots-composio', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  composioBotsOf: () => ({ willDelete: async () => {}, forget: async () => {} })
}))

import { BOT_CREATE_METHOD } from './bots-create'
import type { RpcContext } from '../core'

describe('bots.create atomic department binding (P1-26)', () => {
  it('compensates by deleting the newly created bot and rethrows when department assignment fails', async () => {
    mocks.applyDepartmentMemberAssign.mockRejectedValueOnce(new Error('dept bind failed'))
    const createdBot = {
      id: 'bot-new-1',
      name: 'NewHire',
      agent: 'pelago-direct',
      folderWorkspaceId: 'fw-new-1'
    }
    const deleteMock = vi.fn(async () => {})
    const context = {
      caller: { kind: 'desktop' },
      runtime: {
        bots: {
          assertEnabled: () => {},
          create: vi.fn(async () => createdBot),
          delete: deleteMock,
          list: () => [createdBot]
        },
        pelagoOrg: {
          listDepartments: async () => [{ deptId: 'dept-eng', name: 'Engineering' }]
        }
      }
    } as unknown as RpcContext

    await expect(
      BOT_CREATE_METHOD.handler(
        { name: 'NewHire', agent: 'pelago-direct', departmentId: 'dept-eng', skipFirstRun: true } as never,
        context
      )
    ).rejects.toThrow(/dept bind failed/i)
    expect(deleteMock).toHaveBeenCalledWith({ botId: 'bot-new-1', deleteFolder: true })
  })

  it('rejects unknown departmentId before creating a bot', async () => {
    const createMock = vi.fn()
    const context = {
      caller: { kind: 'desktop' },
      runtime: {
        bots: {
          assertEnabled: () => {},
          create: createMock,
          list: () => []
        },
        pelagoOrg: {
          listDepartments: async () => []
        }
      }
    } as unknown as RpcContext

    await expect(
      BOT_CREATE_METHOD.handler(
        { name: 'NewHire', agent: 'pelago-direct', departmentId: 'dept-missing', skipFirstRun: true } as never,
        context
      )
    ).rejects.toThrow(/Department not found/i)
    expect(createMock).not.toHaveBeenCalled()
  })
})
