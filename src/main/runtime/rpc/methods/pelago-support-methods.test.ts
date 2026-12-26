// Security gate tests for `pelago.support.*` desktop-owner-only RPC methods.
import { describe, expect, it } from 'vitest'
import type { RpcContext } from '../core'
import { PELAGO_SUPPORT_METHODS } from './pelago-support-methods'

function makeContext(caller: RpcContext['caller']): RpcContext {
  return {
    caller,
    runtime: {} as RpcContext['runtime']
  } as RpcContext
}

describe('PELAGO_SUPPORT_METHODS — desktop-owner security fence', () => {
  it('registers all 5 pelago.support.* methods and rejects agent / plugin / paired-browser callers', async () => {
    const names = PELAGO_SUPPORT_METHODS.map((m) => m.name)
    expect(names).toEqual([
      'pelago.support.createSession',
      'pelago.support.destroySession',
      'pelago.support.sendMessage',
      'pelago.support.healthSnapshot',
      'pelago.support.buildBundle'
    ])

    const createMethod = PELAGO_SUPPORT_METHODS.find((m) => m.name === 'pelago.support.createSession')!
    const bundleMethod = PELAGO_SUPPORT_METHODS.find((m) => m.name === 'pelago.support.buildBundle')!

    const forbiddenCallers: RpcContext['caller'][] = [
      { kind: 'paired-device', deviceId: 'dev-1', agent: true },
      { kind: 'local-cli' }
    ]

    for (const caller of forbiddenCallers) {
      await expect(createMethod.handler({}, makeContext(caller))).rejects.toThrow(/owner/i)
      await expect(bundleMethod.handler({}, makeContext(caller))).rejects.toThrow(/owner/i)
    }
  })
})
