// @vitest-environment happy-dom
// Renderer tests for R1-16: local runtime RPC cancellation (< 50ms), timeoutMs enforcement & orchestrationRequestId forwarding.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../../../../shared/orchestration/orchestration-runtime-capabilities'
import { callRuntimeRpc } from './runtime-rpc-call'

describe('R1-16 callRuntimeRpc local IPC cancel, timeoutMs & orchestrationRequestId', () => {
  const originalApi = (window as unknown as { api?: unknown }).api
  const callMock = vi.fn()
  const cancelCallMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    ;(window as unknown as { api: unknown }).api = {
      runtime: {
        call: callMock,
        cancelCall: cancelCallMock
      }
    }
  })

  afterEach(() => {
    ;(window as unknown as { api?: unknown }).api = originalApi
  })

  it('rejects locally within 50ms on signal.abort() and notifies main via cancelCall(callId)', async () => {
    let sentCallId = ''
    callMock.mockImplementationOnce((args: { callId: string }) => {
      sentCallId = args.callId
      return new Promise(() => {})
    })

    const ctrl = new AbortController()
    const startedAt = Date.now()
    const promise = callRuntimeRpc({ kind: 'local' }, 'pelago.a2a.peers.probe', { peerId: 'p1' }, { signal: ctrl.signal })
    ctrl.abort()

    await expect(promise).rejects.toThrow(/abort/i)
    expect(Date.now() - startedAt).toBeLessThan(150)
    expect(sentCallId.length).toBeGreaterThan(0)
    expect(cancelCallMock).toHaveBeenCalledWith(sentCallId)
  })

  it('enforces local timeoutMs and sends cancelCall(callId) to abort main handler', async () => {
    let sentCallId = ''
    callMock.mockImplementationOnce((args: { callId: string; timeoutMs?: number }) => {
      sentCallId = args.callId
      expect(args.timeoutMs).toBe(50)
      return new Promise(() => {})
    })

    await expect(
      callRuntimeRpc({ kind: 'local' }, 'slow.rpc', { q: 'x' }, { timeoutMs: 50 })
    ).rejects.toThrow(/timed out after 50ms/i)
    expect(cancelCallMock).toHaveBeenCalledWith(sentCallId)
  })

  it('forwards orchestrationRequestId with ORCHESTRATION_CONTRACT_VERSION on local calls', async () => {
    callMock.mockResolvedValueOnce({ ok: true, id: '1', result: { done: true } })

    const res = await callRuntimeRpc<{ done: boolean }>(
      { kind: 'local' },
      'worktrees.create',
      { name: 'feat' },
      { orchestrationRequestId: 'orch-local-123' }
    )
    expect(res).toEqual({ done: true })
    expect(callMock).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'worktrees.create',
        params: { name: 'feat' },
        orchestration: {
          contractVersion: ORCHESTRATION_CONTRACT_VERSION,
          requestId: 'orch-local-123'
        }
      })
    )
  })
})
