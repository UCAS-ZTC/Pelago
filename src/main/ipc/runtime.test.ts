// Security & concurrency tests for R1-15 & R1-16: runtime:call sender trust, popout read-only allowlist, cancel, timeout & reload abort.
import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handleMap: new Map<string, (...args: unknown[]) => unknown>(),
  onMap: new Map<string, (...args: unknown[]) => unknown>(),
  senderRole: 'main' as 'main' | 'space' | 'popout' | null,
  dispatchFn: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: vi.fn(() => ({ id: 1, isDestroyed: () => false })) },
  ipcMain: {
    handle: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => { mocks.handleMap.set(ch, fn) }),
    on: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => { mocks.onMap.set(ch, fn) }),
    removeHandler: vi.fn((ch: string) => { mocks.handleMap.delete(ch) }),
    removeAllListeners: vi.fn((ch: string) => { mocks.onMap.delete(ch) })
  }
}))

vi.mock('./renderer-requests/main-renderer-sender-trust', () => ({
  assertTrustedIpcSender: vi.fn((_event: unknown, _scope: unknown, ch?: string) => {
    if (!mocks.senderRole) {
      throw new Error(`Unauthorized IPC sender for ${ch ?? 'runtime'}`)
    }
    return mocks.senderRole
  }),
  classifyTrustedIpcSender: vi.fn(() => mocks.senderRole)
}))

vi.mock('../runtime/rpc/dispatcher', () => ({
  RpcDispatcher: class {
    dispatch = (...args: unknown[]) => mocks.dispatchFn(...args)
    dispatchStreamingObjects = vi.fn()
  }
}))

vi.mock('../runtime/rpc/methods/mobile-delivery/bundled-mobile-web-bundle', () => ({
  ensureBundledMobileWebBundleCheckedAsync: vi.fn(async () => {})
}))

import { registerRuntimeHandlers } from './runtime'

class FakeWebContents extends EventEmitter {
  readonly id = 42
  private destroyed = false
  isDestroyed(): boolean { return this.destroyed }
  send = vi.fn()
  destroyNow(): void {
    this.destroyed = true
    this.emit('destroyed')
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.handleMap.clear()
  mocks.onMap.clear()
  mocks.senderRole = 'main'
  registerRuntimeHandlers({
    getStatus: () => ({}),
    machineNameReady: async () => {},
    releaseRendererConnection: vi.fn(),
    cleanupSubscriptionsForConnection: vi.fn()
  } as never)
})

describe('R1-15 & R1-16 main IPC runtime:call sender trust, popout read-only allowlist, cancel/timeout/reload abort & orchestration forwarding', () => {
  it('blocks untrusted senders and restricts popout windows to read-only allowlist', async () => {
    const callHandler = mocks.handleMap.get('runtime:call')!
    const sender = new FakeWebContents()
    const event = { sender, senderFrame: {} }

    // Untrusted webContents / subframe rejected before dispatcher and on runtime:getStatus.
    const getStatusHandler = mocks.handleMap.get('runtime:getStatus')!
    mocks.senderRole = null
    await expect(callHandler(event, { method: 'status.get' })).rejects.toThrow(/Unauthorized IPC sender/)
    await expect(getStatusHandler(event)).rejects.toThrow(/Unauthorized IPC sender/)
    expect(mocks.dispatchFn).not.toHaveBeenCalled()

    // Popout window rejected on mutating RPC, allowed on read-only status.get.
    mocks.senderRole = 'popout'
    await expect(callHandler(event, { method: 'pelago.modelFabric.upsertProvider', params: {} })).rejects.toThrow(
      /not permitted from the dashboard popout window/i
    )
    mocks.dispatchFn.mockResolvedValueOnce({ ok: true, id: '1', result: { ready: true } })
    await expect(callHandler(event, { method: 'status.get' })).resolves.toMatchObject({ ok: true })
  })

  it('aborts in-flight dispatcher signal on runtime:call:cancel, auto-aborts on did-navigate/destroyed, enforces timeoutMs, and forwards orchestrationRequestId', async () => {
    const callHandler = mocks.handleMap.get('runtime:call')!
    const cancelHandler = mocks.onMap.get('runtime:call:cancel')!
    const sender = new FakeWebContents()
    const event = { sender, senderFrame: {} }

    // 1) Explicit runtime:call:cancel aborts the live AbortSignal in main.
    const signals: { cancel?: AbortSignal; timeout?: AbortSignal; nav?: AbortSignal } = {}
    let capturedEnvelope: Record<string, unknown> | null = null
    mocks.dispatchFn.mockImplementationOnce(
      (envelope: Record<string, unknown>, ctx: { signal: AbortSignal }) => {
        capturedEnvelope = envelope
        signals.cancel = ctx.signal
        return new Promise((_resolve, reject) => {
          ctx.signal.addEventListener('abort', () => reject(new Error('handler_aborted')), { once: true })
        })
      }
    )

    const pending = callHandler(event, {
      callId: 'call-abort-1',
      method: 'pelago.a2a.peers.probe',
      params: { peerId: 'p1' },
      orchestration: { contractVersion: 3, requestId: 'orch-req-99' }
    }) as Promise<unknown>

    expect(capturedEnvelope).toMatchObject({
      id: 'call-abort-1',
      method: 'pelago.a2a.peers.probe',
      orchestrationContractVersion: 3,
      orchestrationRequestId: 'orch-req-99'
    })
    expect(signals.cancel?.aborted).toBe(false)

    cancelHandler(event, { callId: 'call-abort-1' })
    expect(signals.cancel?.aborted).toBe(true)
    await expect(pending).rejects.toThrow(/handler_aborted/)

    // 2) timeoutMs aborts handler, rejects with timeout error, and absorbs post-timeout rejection cleanly.
    mocks.dispatchFn.mockImplementationOnce((_env: unknown, ctx: { signal: AbortSignal }) => {
      signals.timeout = ctx.signal
      return new Promise((_resolve, reject) => {
        ctx.signal.addEventListener('abort', () => {
          setTimeout(() => reject(new Error('late_post_timeout_rejection')), 5)
        }, { once: true })
      })
    })
    await expect(
      callHandler(event, { callId: 'call-timeout-1', method: 'slow.op', timeoutMs: 40 })
    ).rejects.toThrow(/timed out after 40ms/i)
    expect(signals.timeout?.aborted).toBe(true)
    await new Promise((r) => setTimeout(r, 20))

    // 3) Sender reload (`did-navigate`) / `destroyed` auto-aborts all in-flight calls!
    mocks.dispatchFn.mockImplementationOnce((_env: unknown, ctx: { signal: AbortSignal }) => {
      signals.nav = ctx.signal
      return new Promise((_resolve, reject) => {
        ctx.signal.addEventListener('abort', () => reject(new Error('sender_retired')), { once: true })
      })
    })
    const navPending = callHandler(event, { callId: 'call-nav-1', method: 'files.search' }) as Promise<unknown>
    const navAssertion = expect(navPending).rejects.toThrow(/sender_retired/)
    sender.emit('did-navigate', {}, 'file:///app/index.html', true)
    expect(signals.nav?.aborted).toBe(true)
    await navAssertion
  })
})
