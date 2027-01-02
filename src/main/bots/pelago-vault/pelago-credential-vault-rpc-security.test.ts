import { describe, expect, it } from 'vitest'
import type { RpcContext } from '../../runtime/rpc/core'
import { localDesktopOwnerOnly } from '../../runtime/rpc/methods/bots-caller-gates'
import { PELAGO_COMPANY_TOOL_METHODS } from '../../runtime/rpc/methods/pelago-company-tool-methods'
import { PELAGO_CREDENTIAL_VAULT_METHODS } from '../../runtime/rpc/methods/pelago-credential-vault-methods'

function makeContext(overrides: Partial<RpcContext>): RpcContext {
  return {
    caller: { kind: 'desktop' },
    plugin: undefined,
    pairedDeviceId: undefined,
    callerScope: { kind: 'owner' },
    ...overrides
  } as unknown as RpcContext
}

describe('Pelago localDesktopOwnerOnly fail-closed gate (Security C1)', () => {
  it('allows only local desktop owner calls without plugin or pairedDeviceId', () => {
    expect(() =>
      localDesktopOwnerOnly(makeContext({ caller: { kind: 'desktop' } }), 'refused')
    ).not.toThrow()
    expect(() =>
      localDesktopOwnerOnly(
        makeContext({ caller: { kind: 'desktop' }, callerScope: undefined }),
        'refused'
      )
    ).not.toThrow()
  })

  it('rejects paired remote devices, CLI callers, plugins, non-owner scopes, and undefined callers', () => {
    const blocked: Partial<RpcContext>[] = [
      { caller: undefined },
      { caller: { kind: 'local-cli' } as RpcContext['caller'] },
      {
        caller: { kind: 'paired-device', deviceId: 'dev-1' } as unknown as RpcContext['caller'],
        pairedDeviceId: 'dev-1'
      },
      { caller: { kind: 'desktop' }, pairedDeviceId: 'remote-mobile' },
      { caller: { kind: 'desktop' }, plugin: { id: 'p1' } as unknown as RpcContext['plugin'] },
      {
        caller: { kind: 'desktop' },
        callerScope: { kind: 'bot', botId: 'b1' } as unknown as RpcContext['callerScope']
      }
    ]
    for (const ctx of blocked) {
      expect(() => localDesktopOwnerOnly(makeContext(ctx), 'desktop-owner-only')).toThrow(
        'desktop-owner-only'
      )
    }
  })

  it('registers bots.vault.testConnectivity and rejects remote/bot callers fail-closed', async () => {
    const testMethod = PELAGO_CREDENTIAL_VAULT_METHODS.find(
      (m) => m.name === 'bots.vault.testConnectivity'
    )
    expect(testMethod).toBeDefined()
    await expect(
      testMethod!.handler(
        {
          testUrl: 'https://api.github.com/user',
          proxy: { enabled: true, allowedHosts: ['api.github.com'], authScheme: 'bearer' }
        } as never,
        makeContext({ caller: { kind: 'local-cli' } as RpcContext['caller'] })
      )
    ).rejects.toThrow(/local desktop owner/i)
  })

  it('keeps passwords and saves company tools for nobody else either', async () => {
    const params = {
      'bots.vault.keepSecrets': { secrets: [{ kind: 'password', value: 'x' }], hosts: [] },
      'bots.vault.dropKeptSecrets': { refs: ['k3f9a2b7'] },
      'bots.companyTool.list': {},
      'bots.companyTool.save': { draft: {} },
      'bots.companyTool.setFacts': { id: 'v_1', title: 'x' },
      'bots.companyTool.try': { id: 'v_1', kind: 'computer' }
    }
    expect(PELAGO_COMPANY_TOOL_METHODS.map(({ name }) => name).toSorted()).toEqual(Object.keys(params).toSorted())
    for (const method of PELAGO_COMPANY_TOOL_METHODS) {
      for (const caller of [{ kind: 'local-cli' }, { kind: 'paired-device', deviceId: 'd' }, undefined]) {
        await expect(
          method.handler(params[method.name] as never, makeContext({ caller: caller as RpcContext['caller'] }))
        ).rejects.toThrow(/local desktop owner/i)
      }
    }
  })
})
