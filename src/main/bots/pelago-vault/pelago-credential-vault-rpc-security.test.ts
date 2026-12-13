import { describe, expect, it } from 'vitest'
import type { RpcContext } from '../../runtime/rpc/core'
import { localDesktopOwnerOnly } from '../../runtime/rpc/methods/bots-caller-gates'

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
})
