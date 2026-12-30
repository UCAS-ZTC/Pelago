// Tests for Cross-Platform Non-Stealing PiP Monitor Stack:
// showInactive() + focusable:false invariant, non-overlapping bottom-right stack layout,
// 1200ms render-yield throttle, Emergency Stop, Takeover, least-privilege IPC trust, and quit cleanup.
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PIP_CHANNELS,
  PIP_MAX_CURSOR_TRAIL_POINTS,
  PIP_RENDER_YIELD_MS
} from '../../../shared/window-surfaces/pip-monitor-types'
import { computePipStackLayout, PipRenderYieldController } from './pip-stack-layout'

type MockPipWindow = {
  options: Record<string, unknown>
  id: number
  destroyed: boolean
  loadedUrl: string
  webContents: {
    id: number
    mainFrame: { url: string }
    isDestroyed: () => boolean
    getType: () => string
    getURL: () => string
    send: ReturnType<typeof vi.fn>
    session: {
      setPermissionRequestHandler: ReturnType<typeof vi.fn>
      setPermissionCheckHandler: ReturnType<typeof vi.fn>
    }
    on: ReturnType<typeof vi.fn>
    setWindowOpenHandler: ReturnType<typeof vi.fn>
  }
  show: ReturnType<typeof vi.fn>
  showInactive: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
  setBounds: ReturnType<typeof vi.fn>
  setAlwaysOnTop: ReturnType<typeof vi.fn>
  setVisibleOnAllWorkspaces: ReturnType<typeof vi.fn>
  isDestroyed: () => boolean
  loadURL: ReturnType<typeof vi.fn>
  loadFile: ReturnType<typeof vi.fn>
  once: (ev: string, fn: (...args: unknown[]) => void) => void
  on: (ev: string, fn: (...args: unknown[]) => void) => void
}

const mocks = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  createdWindows: [] as MockPipWindow[],
  nextWcId: 800,
  sendToTrustedUI: vi.fn()
}))

vi.mock('electron', () => {
  class MockBrowserWindow {
    options: Record<string, unknown>
    id: number
    destroyed = false
    loadedUrl = ''
    webContents: (typeof mocks.createdWindows)[number]['webContents']
    show = vi.fn()
    showInactive = vi.fn()
    focus = vi.fn()
    destroy = vi.fn(() => {
      this.destroyed = true
    })
    setBounds = vi.fn()
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    loadURL = vi.fn(async (url: string) => {
      this.loadedUrl = url
      this.webContents.mainFrame.url = url
    })
    loadFile = vi.fn(async (filePath: string, opts?: { query?: Record<string, string> }) => {
      const base = pathToFileURL(filePath).href
      const qs = opts?.query ? `?${new URLSearchParams(opts.query).toString()}` : ''
      this.loadedUrl = `${base}${qs}`
      this.webContents.mainFrame.url = this.loadedUrl
    })

    constructor(options: Record<string, unknown>) {
      this.options = options
      this.id = ++mocks.nextWcId
      const mainFrame = { url: '' }
      this.webContents = {
        id: this.id,
        mainFrame,
        isDestroyed: () => this.destroyed,
        getType: () => 'window',
        getURL: () => this.loadedUrl,
        send: vi.fn(),
        session: {
          setPermissionRequestHandler: vi.fn(),
          setPermissionCheckHandler: vi.fn()
        },
        on: vi.fn(),
        setWindowOpenHandler: vi.fn()
      }
      mocks.createdWindows.push(this)
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
    once(ev: string, fn: (...args: unknown[]) => void): void {
      if (ev === 'ready-to-show') {
        fn()
      }
    }
    on(_ev: string, _fn: (...args: unknown[]) => void): void {
      // No-op in unit tests unless invoked.
    }
  }

  return {
    app: { isPackaged: true, isReady: () => true },
    BrowserWindow: MockBrowserWindow,
    ipcMain: {
      handle: vi.fn((ch: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
        mocks.ipcHandlers.set(ch, fn)
      }),
      on: vi.fn()
    },
    nativeTheme: { shouldUseDarkColors: false },
    screen: {
      getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })
    }
  }
})

vi.mock('../desktop-bundle-paths', () => ({
  desktopPreloadPath: () => '/app/out/preload/index.js',
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))

vi.mock('../security/privileged-window-navigation', () => ({
  installPrivilegedWindowNavigationPolicy: vi.fn()
}))

vi.mock('../shared-preload-window-arguments', () => ({
  sharedPreloadWindowArguments: () => []
}))

vi.mock('../../ipc/ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => sender.id === 1,
  sendToTrustedUIRenderer: (...args: unknown[]) => mocks.sendToTrustedUI(...args)
}))

vi.mock('../workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: () => false
}))

vi.mock('../dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: () => false
}))

import { classifyTrustedIpcSender } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import { registerPipMonitorHandlers } from './pip-ipc'
import {
  bindPipMonitorStore,
  disposeAllPipMonitors,
  listPipMonitors,
  triggerPipEmergencyStop,
  triggerPipTakeover,
  upsertPipMonitor
} from './pip-window-stack'

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  )
}

function makeFakeStore() {
  const settings = {
    theme: 'dark',
    appearanceBuiltInPalette: 'nebula-aura',
    uiLanguage: 'zh',
    pipMonitorEnabled: true
  }
  return {
    getSettings: () => settings,
    onSettingsChanged: () => () => {}
  }
}

describe('PiP stack layout & 1200ms render-yield throttle', () => {
  it('stacks multiple PiP windows bottom-right without overlapping or leaking off-screen', () => {
    const workArea = { x: 0, y: 0, width: 1280, height: 720 }
    const slots = computePipStackLayout(5, workArea)
    expect(slots).toHaveLength(5)

    for (const slot of slots) {
      expect(slot.x).toBeGreaterThanOrEqual(workArea.x)
      expect(slot.y).toBeGreaterThanOrEqual(workArea.y)
      expect(slot.x + slot.width).toBeLessThanOrEqual(workArea.x + workArea.width)
      expect(slot.y + slot.height).toBeLessThanOrEqual(workArea.y + workArea.height)
    }

    for (let i = 0; i < slots.length; i += 1) {
      for (let j = i + 1; j < slots.length; j += 1) {
        expect(rectsOverlap(slots[i]!, slots[j]!)).toBe(false)
      }
    }
  })

  it('enforces a strict 1200ms render-yield throttle and coalesces burst frames', () => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    const delivered: number[] = []
    const controller = new PipRenderYieldController<number>((v) => delivered.push(v), {
      yieldMs: PIP_RENDER_YIELD_MS
    })

    // First frame delivers immediately.
    expect(controller.enqueue(1)).toBe(true)
    expect(delivered).toEqual([1])

    // Rapid burst within 1200ms is throttled and coalesced to the latest payload.
    vi.advanceTimersByTime(200)
    expect(controller.enqueue(2)).toBe(false)
    vi.advanceTimersByTime(300)
    expect(controller.enqueue(3)).toBe(false)
    expect(delivered).toEqual([1])

    // Advance remaining 700ms -> 1200ms total elapsed -> delivers coalesced frame 3.
    vi.advanceTimersByTime(700)
    expect(delivered).toEqual([1, 3])

    controller.dispose()
    vi.useRealTimers()
  })
})

describe('PiP Monitor Window Stack lifecycle, showInactive(), Emergency Stop, Takeover & IPC trust', () => {
  beforeEach(() => {
    mocks.ipcHandlers.clear()
    mocks.createdWindows.length = 0
    mocks.sendToTrustedUI.mockClear()
    // Startup tests that share this worker leave the background flag set.
    vi.stubEnv('ORCA_BACKGROUND_LAUNCH', '')
    vi.stubEnv('ORCA_ORCAD_SIDECAR', '')
    vi.stubEnv('ORCA_E2E_HEADLESS', '')
    vi.stubEnv('ORCA_E2E_HEADFUL', '')
    bindPipMonitorStore(makeFakeStore() as never)
  })

  afterEach(() => {
    disposeAllPipMonitors()
    bindPipMonitorStore(null)
    vi.unstubAllEnvs()
  })

  it('spawns non-stealing focusable:false windows revealed only via showInactive()', () => {
    const item = upsertPipMonitor({
      id: 'browser:sess-1',
      kind: 'browser',
      title: 'ERP Portal',
      currentUrl: 'https://erp.example.com',
      cursorPoint: { x: 0.4, y: 0.6, action: 'click', timestamp: 1 }
    })
    expect(item?.id).toBe('browser:sess-1')
    expect(mocks.createdWindows).toHaveLength(1)

    const win = mocks.createdWindows[0]!
    expect(win.options.focusable).toBe(false)
    expect(win.options.alwaysOnTop).toBe(true)
    expect((win.options.webPreferences as { devTools: boolean }).devTools).toBe(false)
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.show).not.toHaveBeenCalled()
    expect(win.focus).not.toHaveBeenCalled()
  })

  it('keeps the window hidden in a background launch', () => {
    vi.stubEnv('ORCA_BACKGROUND_LAUNCH', '1')
    upsertPipMonitor({ id: 'browser:sess-hidden', kind: 'browser', title: 'ERP Portal' })
    expect(mocks.createdWindows).toHaveLength(1)
    expect(mocks.createdWindows[0]!.showInactive).not.toHaveBeenCalled()
    expect(mocks.createdWindows[0]!.show).not.toHaveBeenCalled()
  })

  it('caps virtual cursor trail length and supports Emergency Stop & Takeover', async () => {
    const onStop = vi.fn()
    const onTakeover = vi.fn()

    for (let i = 0; i < PIP_MAX_CURSOR_TRAIL_POINTS + 5; i += 1) {
      upsertPipMonitor(
        {
          id: 'browser:sess-stop',
          kind: 'browser',
          title: 'CRM Task',
          cursorPoint: { x: i / 20, y: 0.5, action: 'move', timestamp: i + 1 }
        },
        { onEmergencyStop: onStop }
      )
    }

    const listed = listPipMonitors()
    expect(listed[0]?.cursorTrail).toHaveLength(PIP_MAX_CURSOR_TRAIL_POINTS)

    const stopRes = await triggerPipEmergencyStop('browser:sess-stop')
    expect(stopRes.ok).toBe(true)
    expect(onStop).toHaveBeenCalledTimes(1)
    expect(listPipMonitors()).toHaveLength(0)

    upsertPipMonitor(
      { id: 'computer:desk-1', kind: 'computer', title: 'Desktop Automation' },
      { onTakeover }
    )
    const takeRes = await triggerPipTakeover('computer:desk-1')
    expect(takeRes.ok).toBe(true)
    expect(onTakeover).toHaveBeenCalledTimes(1)
    expect(listPipMonitors()).toHaveLength(0)
  })

  it('enforces least-privilege IPC scoping per PiP monitor window and disposes cleanly', async () => {
    registerPipMonitorHandlers(makeFakeStore() as never)
    upsertPipMonitor({ id: 'browser:a', kind: 'browser', title: 'Monitor A' })
    upsertPipMonitor({ id: 'browser:b', kind: 'browser', title: 'Monitor B' })

    const winA = mocks.createdWindows[0]!
    const winB = mocks.createdWindows[1]!
    const eventA = { sender: winA.webContents, senderFrame: winA.webContents.mainFrame }

    // PiP windows MUST NEVER be admitted as trusted UI!
    expect(classifyTrustedIpcSender(eventA as never, 'all-trusted-ui')).toBeNull()

    // Window A can fetch its own snapshot.
    const snapA = (await mocks.ipcHandlers.get(PIP_CHANNELS.getSnapshot)?.(
      eventA,
      'browser:a'
    )) as { item: { id: string } }
    expect(snapA.item.id).toBe('browser:a')

    // Window A MUST NOT act on Window B!
    await expect(
      Promise.resolve().then(() =>
        mocks.ipcHandlers.get(PIP_CHANNELS.emergencyStop)?.(eventA, 'browser:b')
      )
    ).rejects.toThrow(/may not act on monitor/)

    disposeAllPipMonitors()
    expect(winA.destroy).toHaveBeenCalled()
    expect(winB.destroy).toHaveBeenCalled()
    expect(listPipMonitors()).toHaveLength(0)
  })
})
