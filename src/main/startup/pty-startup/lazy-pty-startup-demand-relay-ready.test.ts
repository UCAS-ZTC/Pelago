// Regression test for D100:
// installDesktopProviderRoutes' relay `current` route must await `localPtyProviderReady` rather
// than `localPtyReady` so provider relays are not blocked waiting on AgentHookServer startup.
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  installedRoute: null as null | { current: () => Promise<unknown> },
  relayClient: { getDaemonIdentity: () => ({ providerRelay: true }) }
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '1.0.0' }
}))
vi.mock('../../provider-relay/app-provider-relays', () => ({
  installProviderRelayRoute: (route: { current: () => Promise<unknown> }) => {
    mocks.installedRoute = route
  }
}))
vi.mock('../../provider-process/provider-process-spawn', () => ({
  installProviderProcessHost: vi.fn()
}))
vi.mock('../../bots/tool-relay/kept-tool-grants', () => ({
  configureKeptToolGrants: vi.fn()
}))
vi.mock('../../daemon/providers/lifecycle/daemon-provider-state', () => ({
  getDaemonEndpointFacts: () => null,
  getProviderProcessHostClient: () => null,
  getProviderRelayHostClient: () => mocks.relayClient,
  getProviderRelayHostClients: () => [mocks.relayClient]
}))

import { installDesktopProviderRoutes } from './lazy-pty-startup-demand'

describe('installDesktopProviderRoutes relay awaits localPtyProviderReady (D100)', () => {
  it('resolves provider relay client as soon as localPtyProviderReady resolves without waiting for localPtyReady', async () => {
    mocks.installedRoute = null
    installDesktopProviderRoutes({
      ensureServices: () =>
        ({
          localPtyProviderReady: Promise.resolve(),
          // Simulate AgentHookServer still starting up (never resolves during this test).
          localPtyReady: new Promise<void>(() => {})
        }) as never,
      awaitActiveProviderReady: async () => {},
      getStore: () => null,
      isServeMode: false
    })

    expect(mocks.installedRoute).not.toBeNull()
    let settled: unknown = null
    const pending = mocks.installedRoute!.current().then((client) => {
      settled = client
      return client
    })
    await Promise.resolve()
    await Promise.resolve()
    expect(settled).toBe(mocks.relayClient)
    await expect(pending).resolves.toBe(mocks.relayClient)
  })
})
