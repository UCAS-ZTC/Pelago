// Regression tests for D118:
// Under deferred local PTY startup, pty:management:listSessions and pty:management:killOne must
// adopt an externally spawned live local daemon process instead of returning empty/false, while
// remaining zero-idle when no live local daemon exists.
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
  ensureServices: vi.fn()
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
  restartDaemon: vi.fn(async () => {})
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

describe('pty:management listSessions and killOne under deferred PTY startup (D118)', () => {
  it('lists and kills sessions from a live external daemon spawned while PTY startup was deferred', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
    registerDaemonManagementHandlers({
      handle: (ch, fn) => {
        handlers.set(ch, fn as (event: unknown, ...args: unknown[]) => Promise<unknown>)
      }
    })
    const listSessionsHandler = handlers.get('pty:management:listSessions')!
    const killOneHandler = handlers.get('pty:management:killOne')!
    const mainEvent = makeMainEvent()

    // When no live daemon exists, stay zero-idle and do not boot the daemon provider.
    const emptyRes = (await listSessionsHandler(mainEvent)) as { sessions: unknown[] }
    expect(emptyRes.sessions).toEqual([])
    expect(mocks.ensureServices).not.toHaveBeenCalled()

    // Now an external CLI spawns a live local daemon while startup is still deferred.
    mocks.hasLiveDaemon = true
    const shutdown = vi.fn(async () => {})
    const listSessions = vi.fn(async () => [{ sessionId: 'ext-sess-1', pid: 4321 }])
    mocks.ensureServices.mockImplementation(() => {
      mocks.provider = { kind: 'daemon' }
      mocks.adapters = [{ protocolVersion: 7, listSessions, shutdown }]
    })

    const listed = (await listSessionsHandler(mainEvent)) as {
      sessions: { sessionId: string }[]
      degraded: boolean
    }
    expect(mocks.ensureServices).toHaveBeenCalledTimes(1)
    expect(listed.sessions.map((s) => s.sessionId)).toEqual(['ext-sess-1'])

    // Reset to deferred state to verify killOne independently wakes the live daemon and closes the session.
    mocks.deferred = true
    mocks.provider = null
    mocks.adapters = []
    mocks.ensureServices.mockClear()

    const killed = (await killOneHandler(mainEvent, { sessionId: 'ext-sess-1' })) as {
      success: boolean
    }
    expect(mocks.ensureServices).toHaveBeenCalledTimes(1)
    expect(shutdown).toHaveBeenCalledWith('ext-sess-1', { immediate: true })
    expect(killed.success).toBe(true)
  })
})
