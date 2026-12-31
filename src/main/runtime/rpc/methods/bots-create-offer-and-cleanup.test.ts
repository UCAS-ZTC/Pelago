// Regression tests for D091:
// - bots.create with fromOffer must validate departmentId BEFORE consuming the offer card.
// - Rollback on failed department binding must run full security cleanup instead of bare bots.delete.
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  applyDepartmentMemberAssign: vi.fn(),
  deleteBotWithSecurityCleanup: vi.fn()
}))

vi.mock('../../../bots/pelago-org/pelago-department-mutations', () => ({
  applyDepartmentMemberAssign: (...args: unknown[]) => mocks.applyDepartmentMemberAssign(...args)
}))
vi.mock('../../../bots/bot-delete-cleanup', () => ({
  deleteBotWithSecurityCleanup: (...args: unknown[]) => mocks.deleteBotWithSecurityCleanup(...args)
}))

import { BOT_CREATE_METHOD } from './bots-create'
import type { RpcContext } from '../core'

describe('bots.create fromOffer department precheck and rollback cleanup (D091)', () => {
  it('validates departmentId before createFromOffer so an invalid department does not burn the offer card', async () => {
    const createFromOffer = vi.fn()
    const proposer = {
      id: 'proposer-1',
      name: 'Chief',
      agent: 'pelago-direct',
      folderWorkspaceId: 'fw-chief'
    }
    const context = {
      caller: { kind: 'desktop' },
      runtime: {
        bots: {
          assertEnabled: () => {},
          createFromOffer,
          list: () => [proposer]
        },
        pelagoOrg: {
          listDepartments: async () => []
        }
      }
    } as unknown as RpcContext

    await expect(
      BOT_CREATE_METHOD.handler(
        {
          name: 'OfferedBot',
          agent: 'pelago-direct',
          departmentId: 'dept-missing',
          fromOffer: { botId: 'proposer-1', offerId: 'offer-1' },
          skipFirstRun: true
        } as never,
        context
      )
    ).rejects.toThrow(/Department not found: dept-missing/)
    expect(createFromOffer).not.toHaveBeenCalled()
  })

  it('runs deleteBotWithSecurityCleanup when rolling back a failed department assignment', async () => {
    mocks.applyDepartmentMemberAssign.mockRejectedValueOnce(new Error('dept assign boom'))
    mocks.deleteBotWithSecurityCleanup.mockResolvedValueOnce({ deleted: true })
    const createdBot = {
      id: 'bot-rollback-1',
      name: 'RollbackBot',
      agent: 'pelago-direct',
      folderWorkspaceId: 'fw-rb-1'
    }
    const rawDelete = vi.fn(async () => {})
    const context = {
      caller: { kind: 'desktop' },
      runtime: {
        bots: {
          assertEnabled: () => {},
          create: vi.fn(async () => createdBot),
          delete: rawDelete,
          list: () => [createdBot]
        },
        pelagoOrg: {
          listDepartments: async () => [{ deptId: 'dept-eng', name: 'Engineering' }]
        }
      }
    } as unknown as RpcContext

    await expect(
      BOT_CREATE_METHOD.handler(
        {
          name: 'RollbackBot',
          agent: 'pelago-direct',
          departmentId: 'dept-eng',
          skipFirstRun: true
        } as never,
        context
      )
    ).rejects.toThrow(/dept assign boom/)
    expect(mocks.deleteBotWithSecurityCleanup).toHaveBeenCalledWith(
      context.runtime,
      { botId: 'bot-rollback-1', deleteFolder: true },
      { checkUnsavedDrafts: false }
    )
  })
})
