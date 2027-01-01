// Regression test for D116:
// DesktopScriptIsolatedHostPool must lazily evict idle per-channel hosts when resolving new
// requests and expose evictIdle / disposeChannel so completed channels do not accumulate forever.
import { describe, expect, it, vi } from 'vitest'

const disposedChannels: string[] = []

vi.mock('./runtime-host/desktop-script-runtime-host', () => ({
  DesktopScriptRuntimeHost: class MockDesktopScriptRuntimeHost {
    readonly channelKey: string
    constructor(_scriptPath: string, options?: { channelKey?: string }) {
      this.channelKey = options?.channelKey ?? 'default'
    }
    dispose(): void {
      disposedChannels.push(this.channelKey)
    }
  }
}))

import { DesktopScriptIsolatedHostPool } from './desktop-script-isolated-host-pool'

describe('DesktopScriptIsolatedHostPool idle eviction and channel cleanup (D116)', () => {
  it('lazily evicts idle channels past TTL on resolveHost and supports disposeChannel without timers', () => {
    disposedChannels.length = 0
    let now = 1_000
    const pool = new DesktopScriptIsolatedHostPool('bridge.ps1', {
      idleTtlMs: 120_000,
      now: () => now
    } as never)

    pool.resolveHost('chan-a')
    pool.resolveHost('chan-b')
    expect(pool.size()).toBe(2)

    // Touch chan-b at t = 100s so only chan-a expires at t = 125s.
    now = 101_000
    pool.resolveHost('chan-b')
    expect(disposedChannels).toEqual([])

    now = 125_000
    pool.resolveHost('chan-c')
    expect(disposedChannels).toEqual(['chan-a'])
    expect(pool.size()).toBe(2)

    // Explicit disposeChannel removes chan-b immediately.
    expect(
      (pool as unknown as { disposeChannel: (key: string) => boolean }).disposeChannel('chan-b')
    ).toBe(true)
    expect(disposedChannels).toEqual(['chan-a', 'chan-b'])
    expect(pool.size()).toBe(1)

    // Explicit evictIdle clears chan-c once idle past TTL.
    now = 250_000
    expect(
      (pool as unknown as { evictIdle: (maxIdleMs?: number) => number }).evictIdle()
    ).toBe(1)
    expect(disposedChannels).toEqual(['chan-a', 'chan-b', 'chan-c'])
    expect(pool.size()).toBe(0)
  })
})
