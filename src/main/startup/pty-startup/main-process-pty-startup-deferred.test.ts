// Regression tests for D045, D046, and D099:
// - D045: On-demand PTY daemon startup awaits state.shellPathReady before initializing daemon.
// - D046: Deferred PTY startup still eagerly starts agentHookServer so agent hooks work immediately.
// - D099: --orca-restart-local-terminals-as-administrator in process.argv counts as eager demand.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as LazyPtyStartupDemandModule from './lazy-pty-startup-demand'

const mocks = vi.hoisted(() => ({
  initDaemonPtyProvider: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  agentHookStart: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  agentHookSetTmux: vi.fn<(...args: unknown[]) => void>(),
  agentHookSetTransport: vi.fn<(...args: unknown[]) => void>(),
  hasLiveLocalDaemonProcess: vi.fn<() => boolean>(() => false),
  restartAfterElevation: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {})
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp/pelago-pty-startup-test',
    getVersion: () => '0.1.25'
  }
}))

vi.mock('../../daemon/providers/lifecycle/daemon-provider-init', () => ({
  initDaemonPtyProvider: (...args: unknown[]) => mocks.initDaemonPtyProvider(...args)
}))

vi.mock('../../daemon/providers/lifecycle/daemon-provider-state', () => ({
  getDaemonProvider: () => null,
  listLiveDaemonPtyIds: async () => null
}))

vi.mock('../../agent-hooks/server/agent-hook-server', () => ({
  agentHookServer: {
    start: (...args: unknown[]) => mocks.agentHookStart(...args),
    setTmuxManagedPtyResolver: (...args: unknown[]) => mocks.agentHookSetTmux(...args),
    setTransportInterferenceListener: (...args: unknown[]) => mocks.agentHookSetTransport(...args)
  }
}))

vi.mock('../../agent-hooks/observations/local-tmux-managed-pty', () => ({
  createLocalTmuxManagedPtyResolver: () => () => null
}))

vi.mock('../../agent-hooks/observations/local-hook-root-evidence', () => ({
  installLocalHookRootEvidence: () => ({})
}))

vi.mock('../../windows/windows-administrator-restart', () => ({
  RESTART_LOCAL_TERMINALS_ARG: '--orca-restart-local-terminals-as-administrator',
  restartLocalTerminalsAfterElevation: (...args: unknown[]) => mocks.restartAfterElevation(...args)
}))

vi.mock('../../codex/configuration/homes/codex-pane-account-registry', () => ({
  hasAnyRecordedLegacyWslCodexPane: () => false,
  hasRecordedManagedHostCodexPane: () => false,
  reconcileCodexPaneAccountsWithLivePtys: () => {}
}))

vi.mock('./lazy-pty-startup-demand', async (importOriginal) => {
  const actual = await importOriginal<typeof LazyPtyStartupDemandModule>()
  return {
    ...actual,
    hasLiveLocalDaemonProcess: () => mocks.hasLiveLocalDaemonProcess(),
    hydrateLocalPtyRegistryAfterProviderReady: vi.fn()
  }
})

import { mainProcessState } from '../main-process-state'
import { hasEagerLocalTerminalDemand } from './lazy-pty-startup-demand'

const origArgv = [...process.argv]

beforeEach(() => {
  vi.clearAllMocks()
  process.argv = [...origArgv]
  mainProcessState.store = null
  mainProcessState.isServeMode = false
  mainProcessState.shellPathReady = Promise.resolve()
})

afterEach(() => {
  process.argv = [...origArgv]
})

describe('deferred PTY startup shellPath gate, eager agentHookServer, and admin restart demand (D045/D046/D099)', () => {
  it('counts --orca-restart-local-terminals-as-administrator in process.argv as eager demand (D099)', () => {
    expect(hasEagerLocalTerminalDemand(null, false)).toBe(false)
    process.argv.push('--orca-restart-local-terminals-as-administrator')
    expect(hasEagerLocalTerminalDemand(null, false)).toBe(true)
  })

  it('starts agentHookServer eagerly when PTY startup is deferred and awaits shellPathReady on demand (D045/D046)', async () => {
    vi.resetModules()
    const mod = await import('./main-process-pty-startup')
    const stateMod = await import('../main-process-state')

    let resolveShellPath!: () => void
    stateMod.mainProcessState.store = null
    stateMod.mainProcessState.isServeMode = false
    stateMod.mainProcessState.shellPathReady = new Promise<void>((resolve) => {
      resolveShellPath = resolve
    })

    // 1. Deferred boot must still eagerly start agentHookServer (D046), while NOT starting PTY daemon yet.
    const deferred = mod.startTerminalRuntimeStartupServicesIfNeeded()
    await deferred.firstWindowReady
    expect(mod.isLocalPtyStartupDeferred()).toBe(true)
    expect(mocks.agentHookStart).toHaveBeenCalledTimes(1)
    expect(mocks.initDaemonPtyProvider).not.toHaveBeenCalled()

    // 2. Triggering on-demand PTY startup must wait for shellPathReady before initDaemonPtyProvider runs (D045).
    const onDemand = mod.awaitOrStartLocalPtyStartup()
    await Promise.resolve()
    await Promise.resolve()
    expect(mocks.initDaemonPtyProvider).not.toHaveBeenCalled()

    resolveShellPath()
    await onDemand
    expect(mocks.initDaemonPtyProvider).toHaveBeenCalledTimes(1)
    // agentHookServer must not be started twice when on-demand PTY startup runs.
    expect(mocks.agentHookStart).toHaveBeenCalledTimes(1)
  })

  it('opens the window after twelve seconds when the hook server never answers', async () => {
    vi.resetModules()
    vi.useFakeTimers()
    try {
      mocks.agentHookStart.mockImplementationOnce(() => new Promise<void>(() => {}))
      const mod = await import('./main-process-pty-startup')
      const stateMod = await import('../main-process-state')
      stateMod.mainProcessState.store = null
      stateMod.mainProcessState.isServeMode = false
      let isReady = false
      void mod.startTerminalRuntimeStartupServicesIfNeeded().firstWindowReady.then(() => {
        isReady = true
      })
      await vi.advanceTimersByTimeAsync(11_900)
      expect(isReady).toBe(false)
      await vi.advanceTimersByTimeAsync(200)
      expect(isReady).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
