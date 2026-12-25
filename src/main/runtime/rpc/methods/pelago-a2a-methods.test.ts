// Adversarial security tests for R1-01: host-aware owner gates on pelago.a2a.*, pelago.im.*, and pelago.digest.*.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { PELAGO_A2A_METHODS } from './pelago-a2a-methods'
import { PELAGO_DIGEST_METHODS } from './pelago-digest-methods'
import { PELAGO_IM_BRIDGE_METHODS } from './pelago-im-bridge-methods'

function setDesktopHost(enabled: boolean): void {
  setRuntimeDesktopSurface(
    enabled
      ? {
          showNotification: () => true,
          sendToRenderers: () => {},
          hasWindow: () => true,
          hasLiveRenderer: () => true,
          sendToWindow: () => true,
          requestRenderer: () => Promise.reject(new Error('not used'))
        }
      : null
  )
}

function makeCtx(
  caller: RpcContext['caller'],
  opts?: { pairedDeviceId?: string; callerScope?: RpcContext['callerScope']; botCli?: boolean; plugin?: boolean }
) {
  const a2aSpies = {
    getSnapshot: vi.fn(async () => ({ server: { listening: false }, peers: [] })),
    configureServer: vi.fn(async () => ({ server: { listening: true }, peers: [] })),
    createClientToken: vi.fn(async () => ({ tokenId: 't1', rawToken: 'plg_a2a_test' }))
  }
  const imSpies = {
    getSnapshot: vi.fn(async () => ({ feishu: { enabled: false }, telegram: { enabled: false } })),
    updateFeishu: vi.fn(async () => ({ feishu: { enabled: true } })),
    startPairing: vi.fn(async () => ({ code: '123456' }))
  }
  const digestSpies = {
    getStatus: vi.fn(() => ({ enabled: true, lastSentAt: null }))
  }
  const ctx = {
    caller,
    ...(opts?.pairedDeviceId ? { pairedDeviceId: opts.pairedDeviceId } : {}),
    ...(opts?.callerScope ? { callerScope: opts.callerScope } : {}),
    ...(opts?.plugin ? { plugin: { id: 'p-1', name: 'p-1' } } : {}),
    runtime: {
      pelagoA2a: a2aSpies,
      imBridge: imSpies,
      pelagoDesktopBriefing: digestSpies
    }
  } as unknown as RpcContext
  if (opts?.botCli) {
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-bot-1' })
  }
  return { ctx, a2aSpies, imSpies, digestSpies }
}

afterEach(() => {
  setRuntimeDesktopSurface(null)
})

describe('R1-01 host-aware owner gates on pelago.a2a.*, pelago.im.*, and pelago.digest.*', () => {
  const a2aStatus = PELAGO_A2A_METHODS.find((m) => m.name === 'pelago.a2a.status')!
  const a2aConfig = PELAGO_A2A_METHODS.find((m) => m.name === 'pelago.a2a.server.configure')!
  const a2aCreateToken = PELAGO_A2A_METHODS.find((m) => m.name === 'pelago.a2a.tokens.create')!
  const imStatus = PELAGO_IM_BRIDGE_METHODS.find((m) => m.name === 'pelago.im.status')!
  const imFeishu = PELAGO_IM_BRIDGE_METHODS.find((m) => m.name === 'pelago.im.updateFeishu')!
  const imPair = PELAGO_IM_BRIDGE_METHODS.find((m) => m.name === 'pelago.im.startPairing')!
  const digestStatus = PELAGO_DIGEST_METHODS.find((m) => m.name === 'pelago.digest.status')!

  it('rejects paired desktop with [local_desktop_only] and all other remote/agent callers with 0 service calls on desktop host', async () => {
    setDesktopHost(true)

    const local = makeCtx({ kind: 'desktop' })
    await expect(a2aStatus.handler({} as never, local.ctx)).resolves.toBeDefined()
    await expect(a2aConfig.handler({ enabled: true } as never, local.ctx)).resolves.toBeDefined()
    await expect(a2aCreateToken.handler({ label: 'Partner', allowedSkillIds: ['s1'] } as never, local.ctx)).resolves.toBeDefined()
    await expect(imStatus.handler({} as never, local.ctx)).resolves.toBeDefined()
    await expect(imFeishu.handler({ enabled: true } as never, local.ctx)).resolves.toBeDefined()
    await expect(digestStatus.handler({} as never, local.ctx)).resolves.toBeDefined()

    const pairedDesk = makeCtx(
      { kind: 'paired-device', deviceId: 'desk-1' },
      { pairedDeviceId: 'desk-1', callerScope: { kind: 'runtime-paired', grants: [] } }
    )
    await expect(a2aStatus.handler({} as never, pairedDesk.ctx)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(a2aConfig.handler({ enabled: true } as never, pairedDesk.ctx)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(imStatus.handler({} as never, pairedDesk.ctx)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(imPair.handler({ channel: 'feishu' } as never, pairedDesk.ctx)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(digestStatus.handler({} as never, pairedDesk.ctx)).rejects.toThrow(/\[local_desktop_only\]/)
    expect(pairedDesk.a2aSpies.getSnapshot).not.toHaveBeenCalled()
    expect(pairedDesk.imSpies.getSnapshot).not.toHaveBeenCalled()
    expect(pairedDesk.digestSpies.getStatus).not.toHaveBeenCalled()

    const hostileCallers = [
      makeCtx({ kind: 'paired-device', deviceId: 'b1' }, { pairedDeviceId: 'b1', callerScope: { kind: 'runtime-paired', grants: [], browser: true } }),
      makeCtx({ kind: 'paired-device', deviceId: 'm1' }, { pairedDeviceId: 'm1', callerScope: { kind: 'mobile' } }),
      makeCtx({ kind: 'local-cli' }),
      makeCtx({ kind: 'paired-device', deviceId: 'ag-1', agent: true }),
      makeCtx({ kind: 'desktop' }, { botCli: true }),
      makeCtx({ kind: 'desktop' }, { plugin: true })
    ]
    for (const hostile of hostileCallers) {
      await expect(a2aStatus.handler({} as never, hostile.ctx)).rejects.toThrow(/owner/i)
      await expect(imStatus.handler({} as never, hostile.ctx)).rejects.toThrow(/owner/i)
      await expect(digestStatus.handler({} as never, hostile.ctx)).rejects.toThrow(/owner/i)
      expect(hostile.a2aSpies.getSnapshot).not.toHaveBeenCalled()
      expect(hostile.imSpies.getSnapshot).not.toHaveBeenCalled()
      expect(hostile.digestSpies.getStatus).not.toHaveBeenCalled()
    }
  })

  it('allows authenticated paired desktop on headless Node/WSL/SSH hosts while keeping browser/mobile/agent/bot-cli blocked', async () => {
    setDesktopHost(false)
    const pairedDesk = makeCtx(
      { kind: 'paired-device', deviceId: 'desk-1' },
      { pairedDeviceId: 'desk-1', callerScope: { kind: 'runtime-paired', grants: [] } }
    )
    await expect(a2aStatus.handler({} as never, pairedDesk.ctx)).resolves.toBeDefined()
    await expect(imStatus.handler({} as never, pairedDesk.ctx)).resolves.toBeDefined()
    await expect(digestStatus.handler({} as never, pairedDesk.ctx)).resolves.toBeDefined()
    expect(pairedDesk.a2aSpies.getSnapshot).toHaveBeenCalledTimes(1)
    expect(pairedDesk.imSpies.getSnapshot).toHaveBeenCalledTimes(1)
    expect(pairedDesk.digestSpies.getStatus).toHaveBeenCalledTimes(1)

    const browser = makeCtx(
      { kind: 'paired-device', deviceId: 'b1' },
      { pairedDeviceId: 'b1', callerScope: { kind: 'runtime-paired', grants: [], browser: true } }
    )
    const mobile = makeCtx(
      { kind: 'paired-device', deviceId: 'm1' },
      { pairedDeviceId: 'm1', callerScope: { kind: 'mobile' } }
    )
    await expect(a2aStatus.handler({} as never, browser.ctx)).rejects.toThrow(/owner/i)
    await expect(imStatus.handler({} as never, mobile.ctx)).rejects.toThrow(/owner/i)
    await expect(digestStatus.handler({} as never, browser.ctx)).rejects.toThrow(/owner/i)
  })
})
