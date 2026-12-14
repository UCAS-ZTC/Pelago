// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isRecoverableRemoteRuntimeConnectionError,
  toRemoteRuntimeClientErrorLike
} from '../../../../../shared/remote-runtime/remote-runtime-client-error-classification'
import { WebRuntimeConnectionWaiters } from './web-runtime-connection-waiters'

afterEach(() => {
  vi.useRealTimers()
})

describe('WebRuntimeConnectionWaiters Pelago error copy & recoverability', () => {
  it('emits Pelago-branded unavailable errors with Tailscale hint and recoverable code', async () => {
    const waiters = new WebRuntimeConnectionWaiters({
      endpoint: 'ws://100.101.12.7:6768',
      getState: () => 'connecting',
      getAuthError: () => new Error('auth failed'),
      isIntentionallyClosed: () => false
    })

    const pending = waiters.wait(5_000)
    waiters.rejectUnavailable()

    const err = await pending.catch((caught: unknown) => caught)
    expect(err).toBeInstanceOf(Error)
    const message = (err as Error).message
    expect(message).toContain('Could not connect to the remote Pelago runtime.')
    expect(message).toContain('tailnet')
    expect(message).not.toContain('Orca')
    expect(isRecoverableRemoteRuntimeConnectionError(toRemoteRuntimeClientErrorLike(err))).toBe(
      true
    )
  })

  it('emits Pelago-branded timeout and closed errors that classify as recoverable', async () => {
    vi.useFakeTimers()
    const waiters = new WebRuntimeConnectionWaiters({
      endpoint: 'ws://192.168.1.40:6768',
      getState: () => 'connecting',
      getAuthError: () => new Error('auth failed'),
      isIntentionallyClosed: () => false
    })

    const pending = waiters.wait(100)
    vi.advanceTimersByTime(100)

    const timeoutErr = await pending.catch((caught: unknown) => caught)
    expect((timeoutErr as Error).message).toContain(
      'Timed out while connecting to the remote Pelago runtime.'
    )
    expect((timeoutErr as Error).message).toContain('Tailscale')
    expect((timeoutErr as Error).message).not.toContain('Orca')
    expect(
      isRecoverableRemoteRuntimeConnectionError(toRemoteRuntimeClientErrorLike(timeoutErr))
    ).toBe(true)

    const closedWaiters = new WebRuntimeConnectionWaiters({
      endpoint: 'ws://192.168.1.40:6768',
      getState: () => 'disconnected',
      getAuthError: () => new Error('auth failed'),
      isIntentionallyClosed: () => true
    })
    const closedErr = await closedWaiters.wait().catch((caught: unknown) => caught)
    expect((closedErr as Error).message).toBe('Remote Pelago runtime connection closed.')
    expect(
      isRecoverableRemoteRuntimeConnectionError(toRemoteRuntimeClientErrorLike(closedErr))
    ).toBe(true)
  })
})
