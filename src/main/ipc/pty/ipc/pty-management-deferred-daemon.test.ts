// Regression tests for D018 and D075:
// - D018: pty:management:killAll under deferred startup wakes live external daemons to kill their
//   sessions and reports listingIncomplete=true when holding for a newer protocol daemon.
// - D075: pty:management:restart under deferred startup still restarts a pre-existing live daemon
//   instead of merely adopting it and returning success.
import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  deferred: true,
  hasLiveDaemon: false,
  holdingNewer: false,
  provider: null as unknown,
  adapters: [] as {
    protocolVersion: number
    listSessions: ReturnType<typeof vi.fn>
    shutdown: ReturnType<typeof vi.fn>
  }[],
  ensureServices: vi.fn(),
  restartDaemon: vi.fn(async () => {})
}))

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() }
}))
vi.mock('../../ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => sender.id === 1
}))
vi.mock('../../../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))
vi.mock('../../../window/workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: () => false
}))
vi.mock('../../../window/dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: () => false
}))
vi.mock('../../../daemon/providers/lifecycle/daemon-provider-state', () => ({
  getDaemonProvider: () => mocks.provider,
  getCurrentDaemonMacTccAttributionHealth: async () => 'healthy'
}))
vi.mock('../../../daemon/providers/lifecycle/daemon-provider-routing', () => ({
  getAllDaemonAdapters: () => mocks.adapters,
  getCurrentDaemonAdapter: () => mocks.adapters[0]
}))
vi.mock('../../../daemon/providers/routing/daemon-newer-protocol-hold', () => ({
  isHoldingForNewerProtocolDaemon: () => mocks.holdingNewer
}))
vi.mock('../../../daemon/providers/lifecycle/daemon-provider-restart', () => ({
  restartDaemon: () => mocks.restartDaemon()
}))
vi.mock('../../../startup/pty-startup/main-process-pty-startup', () => ({
  isLocalPtyStartupDeferred: () => mocks.deferred,
  ensureTerminalRuntimeStartupServices: () => {
    mocks.ensureServices()
    mocks.deferred = false
    return {
      firstWindowReady: Promise.resolve(),
      localPtyReady: Promise.resolve(),
      localPtyProviderReady: Promise.resolve()
    }
  }
}))
vi.mock('../../../startup/pty-startup/lazy-pty-startup-demand', () => ({
  hasLiveLocalDaemonProcess: () => mocks.hasLiveDaemon
}))

import { registerDaemonManagementHandlers } from './pty-management'

function makeMainEvent() {
  const filePath =
    process.platform === 'win32'
      ? 'C:\\app\\out\\renderer\\index.html'
      : '/app/out/renderer/index.html'
  const url = pathToFileURL(filePath).href
  const mainFrame = { url }
  return {
    sender: {
      id: 1,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => url,
      mainFrame
    },
    senderFrame: mainFrame
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.deferred = true
  mocks.hasLiveDaemon = false
  mocks.holdingNewer = false
  mocks.provider = null
  mocks.adapters = []
})

describe('pty:management killAll and restart under deferred PTY startup (D018/D075)', () => {
  it('killAll wakes and kills sessions on a live external daemon and flags listingIncomplete when holding newer daemon (D018)', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
    registerDaemonManagementHandlers({
      handle: (ch, fn) => {
        handlers.set(ch, fn as (event: unknown, ...args: unknown[]) => Promise<unknown>)
      }
    })
    const killAll = handlers.get('pty:management:killAll')!
    const mainEvent = makeMainEvent()

    // Case 1: Holding for newer protocol daemon while deferred -> must report listingIncomplete: true.
    mocks.holdingNewer = true
    const heldRes = (await killAll(mainEvent)) as { listingIncomplete?: boolean }
    expect(heldRes.listingIncomplete).toBe(true)

    // Case 2: Pre-existing live daemon spawned externally -> killAll must wake provider and shut down its session!
    mocks.holdingNewer = false
    mocks.deferred = true
    mocks.hasLiveDaemon = true
    let alive = true
    const shutdown = vi.fn(async () => {
      alive = false
    })
    const listSessions = vi.fn(async () =>
      alive ? [{ sessionId: 'ext-pty-1', pid: 1234 }] : []
    )
    mocks.ensureServices.mockImplementation(() => {
      mocks.provider = { kind: 'daemon' }
      mocks.adapters = [{ protocolVersion: 7, listSessions, shutdown }]
    })

    const killedRes = (await killAll(mainEvent)) as {
      killedCount: number
      remainingCount: number
      killedSessionIds: string[]
    }
    expect(mocks.ensureServices).toHaveBeenCalledTimes(1)
    expect(shutdown).toHaveBeenCalledWith('ext-pty-1', { immediate: true })
    expect(killedRes.killedCount).toBe(1)
    expect(killedRes.remainingCount).toBe(0)
    expect(killedRes.killedSessionIds).toEqual(['ext-pty-1'])
  })

  it('restart invokes restartDaemon when a pre-existing live daemon already existed during deferred startup (D075)', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
    registerDaemonManagementHandlers({
      handle: (ch, fn) => {
        handlers.set(ch, fn as (event: unknown, ...args: unknown[]) => Promise<unknown>)
      }
    })
    const restart = handlers.get('pty:management:restart')!
    const mainEvent = makeMainEvent()

    mocks.deferred = true
    mocks.hasLiveDaemon = true
    mocks.ensureServices.mockImplementation(() => {
      mocks.provider = { kind: 'daemon' }
    })

    const res = (await restart(mainEvent)) as { success: boolean }
    expect(res.success).toBe(true)
    expect(mocks.ensureServices).toHaveBeenCalledTimes(1)
    expect(mocks.restartDaemon).toHaveBeenCalledTimes(1)
  })
})
