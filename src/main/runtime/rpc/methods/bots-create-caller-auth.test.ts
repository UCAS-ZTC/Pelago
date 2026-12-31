// Permanent regression tests ensuring bots.create fails closed on unidentified, plugin-scoped, or bot-cli-scoped callers (D037).
import { describe, expect, it, vi } from 'vitest'
import type { RpcContext } from '../core'
import { BOT_CREATE_METHOD } from './bots-create'

function makeRuntime() {
  const create = vi.fn(async (params: { name: string }) => ({
    id: 'bot-created-1',
    name: params.name,
    agent: 'pelago-direct',
    folderWorkspaceId: 'fw-created-1'
  }))
  return {
    create,
    runtime: {
      bots: {
        assertEnabled: () => {},
        enabled: () => true,
        create,
        delete: vi.fn(async () => {}),
        list: () => []
      },
      pelagoOrg: {
        listDepartments: async () => [],
        findActiveDelegationForSession: async () => null,
        createProposal: vi.fn(),
        recordAudit: vi.fn()
      }
    }
  }
}

describe('bots.create caller identity fail-closed guard (D037)', () => {
  it('refuses to create an employee when caller identity is missing', async () => {
    const { create, runtime } = makeRuntime()
    const context = { runtime } as unknown as RpcContext

    await expect(
      BOT_CREATE_METHOD.handler(
        { name: 'Unidentified Bot', agent: 'pelago-direct', skipFirstRun: true } as never,
        context
      )
    ).rejects.toThrow(/not permitted|owner|caller/i)
    expect(create).not.toHaveBeenCalled()
  })

  it('refuses to create an employee when callerScope is plugin even without context.plugin', async () => {
    const { create, runtime } = makeRuntime()
    const context = {
      runtime,
      caller: { kind: 'desktop' },
      callerScope: { kind: 'plugin', pluginKey: 'thirdparty.ext' }
    } as unknown as RpcContext

    await expect(
      BOT_CREATE_METHOD.handler(
        { name: 'Plugin Scope Bot', agent: 'pelago-direct', skipFirstRun: true } as never,
        context
      )
    ).rejects.toThrow(/not permitted|owner|plugin/i)
    expect(create).not.toHaveBeenCalled()
  })

  it('refuses to create an employee when callerScope is bot-cli without verified governance authorization', async () => {
    const { create, runtime } = makeRuntime()
    const context = {
      runtime,
      caller: { kind: 'desktop' },
      callerScope: { kind: 'bot-cli' }
    } as unknown as RpcContext

    await expect(
      BOT_CREATE_METHOD.handler(
        { name: 'BotCli Scope Bot', agent: 'pelago-direct', skipFirstRun: true } as never,
        context
      )
    ).rejects.toThrow()
    expect(create).not.toHaveBeenCalled()
  })

  it('allows the desktop owner to create an employee normally', async () => {
    const { create, runtime } = makeRuntime()
    const context = {
      runtime,
      caller: { kind: 'desktop' }
    } as unknown as RpcContext

    await expect(
      BOT_CREATE_METHOD.handler(
        { name: 'Owner Bot', agent: 'pelago-direct', skipFirstRun: true } as never,
        context
      )
    ).resolves.toMatchObject({ bot: { id: 'bot-created-1', name: 'Owner Bot' } })
    expect(create).toHaveBeenCalledTimes(1)
  })
})
