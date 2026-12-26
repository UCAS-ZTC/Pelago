// Tests for Global Floating Quick Chat ("Ask Chief"): shortcut lifecycle, conflict safety,
// privacy-first opt-in foreground context helper, least-privilege IPC sender trust, and expand-to-main.
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_QUICK_CHAT_SHORTCUT,
  QUICK_CHAT_CHANNELS
} from '../../../shared/window-surfaces/quick-chat-types'
import {
  captureForegroundWindowContext,
  parseForegroundTabOutput,
  type ForegroundProcessRunner
} from './foreground-context-helper'
import {
  normalizeQuickChatShortcut,
  QuickChatShortcutManager,
  type GlobalShortcutAdapter
} from './quick-chat-shortcut'

type MockQuickChatWindow = {
  options: Record<string, unknown>
  id: number
  visible: boolean
  destroyed: boolean
  listeners: Map<string, ((...args: unknown[]) => void)[]>
  webContents: {
    id: number
    url: string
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
  hide: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
  destroy: ReturnType<typeof vi.fn>
  setBounds: ReturnType<typeof vi.fn>
  setAlwaysOnTop: ReturnType<typeof vi.fn>
  setVisibleOnAllWorkspaces: ReturnType<typeof vi.fn>
  isVisible: () => boolean
  isDestroyed: () => boolean
  once: (ev: string, fn: (...args: unknown[]) => void) => void
  on: (ev: string, fn: (...args: unknown[]) => void) => void
  loadURL: ReturnType<typeof vi.fn>
  loadFile: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  createdWindows: [] as MockQuickChatWindow[],
  nextWcId: 500,
  mainWindowSend: vi.fn(),
  sendToTrustedUI: vi.fn(),
  safelyRevealWindow: vi.fn(),
  appFocus: vi.fn(),
  isPackaged: true
}))

vi.mock('electron', () => {
  class MockBrowserWindow {
    options: Record<string, unknown>
    id: number
    visible = false
    destroyed = false
    listeners = new Map<string, ((...args: unknown[]) => void)[]>()
    webContents: (typeof mocks.createdWindows)[number]['webContents']
    show = vi.fn(() => {
      this.visible = true
    })
    hide = vi.fn(() => {
      this.visible = false
    })
    focus = vi.fn()
    destroy = vi.fn(() => {
      this.destroyed = true
      this.visible = false
    })
    setBounds = vi.fn()
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})

    constructor(options: Record<string, unknown>) {
      this.options = options
      this.id = ++mocks.nextWcId
      const url = `${pathToFileURL(process.platform === 'win32' ? 'C:\\app\\out\\renderer\\popout.html' : '/app/out/renderer/popout.html').href}?surface=quick-chat`
      const mainFrame = { url }
      this.webContents = {
        id: this.id,
        url,
        mainFrame,
        isDestroyed: () => this.destroyed,
        getType: () => 'window',
        getURL: () => url,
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
    isVisible(): boolean {
      return this.visible && !this.destroyed
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
    once(ev: string, fn: (...args: unknown[]) => void): void {
      const list = this.listeners.get(ev) ?? []
      list.push(fn)
      this.listeners.set(ev, list)
      if (ev === 'ready-to-show') {
        fn()
      }
    }
    on(ev: string, fn: (...args: unknown[]) => void): void {
      const list = this.listeners.get(ev) ?? []
      list.push(fn)
      this.listeners.set(ev, list)
    }
  }

  return {
    app: {
      get isPackaged() {
        return mocks.isPackaged
      },
      isReady: () => true,
      focus: (...args: unknown[]) => mocks.appFocus(...args)
    },
    BrowserWindow: MockBrowserWindow,
    ipcMain: {
      handle: vi.fn((ch: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
        mocks.ipcHandlers.set(ch, fn)
      }),
      on: vi.fn(),
      removeHandler: vi.fn((ch: string) => {
        mocks.ipcHandlers.delete(ch)
      })
    },
    globalShortcut: {
      isRegistered: vi.fn(() => false),
      register: vi.fn(() => true),
      unregister: vi.fn()
    },
    nativeTheme: { shouldUseDarkColors: false },
    screen: {
      getCursorScreenPoint: () => ({ x: 640, y: 400 }),
      getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }),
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

vi.mock('../activation/focus-existing-window', () => ({
  safelyRevealWindow: (...args: unknown[]) => mocks.safelyRevealWindow(...args)
}))

vi.mock('../activation/foreground-activation-policy', () => ({
  isBackgroundLaunch: () => false
}))

vi.mock('../../ipc/ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => sender.id === 1,
  getTrustedUIRendererWindow: () => ({
    isDestroyed: () => false,
    webContents: { send: mocks.mainWindowSend }
  }),
  sendToTrustedUIRenderer: (...args: unknown[]) => mocks.sendToTrustedUI(...args)
}))

vi.mock('../workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: () => false
}))

vi.mock('../dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: () => false
}))

import { classifyTrustedIpcSender } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import { computeQuickChatBounds, getQuickChatWindow } from './quick-chat-window'
import { disposeQuickChatLifecycle, registerQuickChatHandlers, toggleQuickChat } from './quick-chat-ipc'

function makeFakeStore(initial: Record<string, unknown> = {}) {
  let settings: Record<string, unknown> = {
    theme: 'light',
    appearanceBuiltInPalette: 'nebula-aura',
    uiLanguage: 'en',
    quickChatEnabled: true,
    quickChatShortcut: DEFAULT_QUICK_CHAT_SHORTCUT,
    quickChatForegroundContextEnabled: false,
    ...initial
  }
  const listeners = new Set<(u: Record<string, unknown>, s: Record<string, unknown>) => void>()
  return {
    getSettings: () => settings,
    getUI: () => ({}),
    updateSettings: (updates: Record<string, unknown>) => {
      settings = { ...settings, ...updates }
      for (const fn of listeners) {
        fn(updates, settings)
      }
    },
    onSettingsChanged: (fn: (u: Record<string, unknown>, s: Record<string, unknown>) => void) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onUIChanged: () => () => {}
  }
}

function makeMainEvent() {
  const url = pathToFileURL(
    process.platform === 'win32'
      ? 'C:\\app\\out\\renderer\\index.html'
      : '/app/out/renderer/index.html'
  ).href
  const mainFrame = { url }
  return {
    sender: { id: 1, isDestroyed: () => false, getType: () => 'window', getURL: () => url, mainFrame },
    senderFrame: mainFrame
  }
}

describe('Quick Chat shortcut manager', () => {
  it('registers default shortcut, avoids conflicts, and unregisters cleanly', () => {
    const claimed = new Set<string>(['Alt+Shift+Space'])
    const adapter: GlobalShortcutAdapter = {
      isRegistered: (acc) => claimed.has(acc),
      register: vi.fn((acc) => {
        claimed.add(acc)
        return true
      }),
      unregister: vi.fn((acc) => {
        claimed.delete(acc)
      })
    }
    const onTrigger = vi.fn()
    const mgr = new QuickChatShortcutManager(onTrigger, adapter)

    const initial = mgr.sync({ enabled: true, shortcut: DEFAULT_QUICK_CHAT_SHORTCUT })
    expect(initial.registered).toBe(true)
    expect(adapter.register).toHaveBeenCalledWith(DEFAULT_QUICK_CHAT_SHORTCUT, onTrigger)

    // Attempt to switch to an already-claimed shortcut: must refuse without clobbering it.
    const conflict = mgr.sync({ enabled: true, shortcut: 'Alt+Shift+Space' })
    expect(conflict.registered).toBe(false)
    expect(conflict.conflictReason).toBe('already-registered')
    expect(claimed.has('Alt+Shift+Space')).toBe(true)

    // Disabling unregisters cleanly.
    const disabled = mgr.sync({ enabled: false, shortcut: DEFAULT_QUICK_CHAT_SHORTCUT })
    expect(disabled.enabled).toBe(false)
    expect(disabled.registered).toBe(false)
  })

  it('normalizes malformed shortcuts back to default', () => {
    expect(normalizeQuickChatShortcut('')).toBe(DEFAULT_QUICK_CHAT_SHORTCUT)
    expect(normalizeQuickChatShortcut('Space')).toBe(DEFAULT_QUICK_CHAT_SHORTCUT)
    expect(normalizeQuickChatShortcut('CommandOrControl+Alt+K')).toBe('CommandOrControl+Alt+K')
  })
})

describe('Foreground window context helper (privacy-first opt-in)', () => {
  it('returns null without spawning any process when disabled', async () => {
    const runner = vi.fn() as unknown as ForegroundProcessRunner
    const ctx = await captureForegroundWindowContext({ enabled: false, platform: 'win32', runner })
    expect(ctx).toBeNull()
    expect(runner).not.toHaveBeenCalled()
  })

  it('captures only app name & window title when opted in and filters out Pelago itself', async () => {
    const runner = vi.fn(async () => ({
      stdout: 'Code\tquick-chat-ipc.ts - Visual Studio Code\n',
      stderr: '',
      code: 0,
      signal: null,
      timedOut: false
    })) as unknown as ForegroundProcessRunner

    const ctx = await captureForegroundWindowContext({
      enabled: true,
      platform: 'win32',
      runner,
      now: () => 1700000000000
    })
    expect(ctx).toEqual({
      appName: 'Code',
      windowTitle: 'quick-chat-ipc.ts - Visual Studio Code',
      capturedAt: 1700000000000
    })

    expect(parseForegroundTabOutput('Pelago\tPelago — Ask Chief\n', 1)).toBeNull()
  })
})

describe('Quick Chat window, IPC least-privilege trust, context opt-in & expand', () => {
  beforeEach(() => {
    mocks.ipcHandlers.clear()
    mocks.createdWindows.length = 0
    mocks.mainWindowSend.mockClear()
    mocks.sendToTrustedUI.mockClear()
    mocks.safelyRevealWindow.mockClear()
    mocks.appFocus.mockClear()
    mocks.isPackaged = true
  })

  afterEach(() => {
    disposeQuickChatLifecycle()
  })

  it('centers bounds safely inside workArea even on small displays', () => {
    const bounds = computeQuickChatBounds({ x: 100, y: 50, width: 400, height: 300 })
    expect(bounds.x).toBeGreaterThanOrEqual(100)
    expect(bounds.y).toBeGreaterThanOrEqual(50)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(500)
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(350)
  })

  it('enforces devTools:!isPackaged, least-privilege IPC trust, opt-in chip, and expand-to-main', async () => {
    const store = makeFakeStore()
    const runner = vi.fn(async () => ({
      stdout: 'Chrome\tQ4 Financial Report\n',
      stderr: '',
      code: 0,
      signal: null,
      timedOut: false
    })) as unknown as ForegroundProcessRunner

    const shortcutAdapter: GlobalShortcutAdapter = {
      isRegistered: vi.fn(() => false),
      register: vi.fn(() => true),
      unregister: vi.fn()
    }

    registerQuickChatHandlers(store as never, {
      onUpdateSettings: (updates) => store.updateSettings(updates as Record<string, unknown>),
      shortcutAdapter,
      foregroundRunner: runner
    })

    // Open Quick Chat while foreground context opt-in is OFF by default.
    const opened = await toggleQuickChat(store as never)
    expect(opened).toBe(true)
    expect(runner).not.toHaveBeenCalled()

    const win = getQuickChatWindow() as unknown as (typeof mocks.createdWindows)[number]
    expect(win).toBeTruthy()
    expect((win.options.webPreferences as { devTools: boolean }).devTools).toBe(false)
    expect((win.options.webPreferences as { sandbox: boolean }).sandbox).toBe(true)

    const qcEvent = { sender: win.webContents, senderFrame: win.webContents.mainFrame }
    // Least-privilege fence: Quick Chat window MUST NEVER be admitted by all-trusted-ui / main-only!
    expect(classifyTrustedIpcSender(qcEvent as never, 'all-trusted-ui')).toBeNull()
    expect(classifyTrustedIpcSender(qcEvent as never, 'main-only')).toBeNull()

    // Quick Chat window CAN read its own minimal state.
    const state = (await mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.getState)?.(qcEvent)) as {
      foregroundContextEnabled: boolean
      activeContext: unknown
    }
    expect(state.foregroundContextEnabled).toBe(false)
    expect(state.activeContext).toBeNull()

    // Untrusted subframe MUST be rejected on quickChat:send.
    const spoofedSubframe = { sender: win.webContents, senderFrame: { url: 'https://evil.example' } }
    await expect(
      Promise.resolve().then(() =>
        mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.send)?.(spoofedSubframe, { text: 'hi' })
      )
    ).rejects.toThrow(/Unauthorized IPC sender/)

    // Opt-in foreground context captures app + window title chip.
    const afterOptIn = (await mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.setContextOptIn)?.(
      qcEvent,
      true
    )) as { foregroundContextEnabled: boolean; activeContext: { appName: string; windowTitle: string } | null }
    expect(afterOptIn.foregroundContextEnabled).toBe(true)
    expect(afterOptIn.activeContext?.appName).toBe('Chrome')
    expect(afterOptIn.activeContext?.windowTitle).toBe('Q4 Financial Report')

    // Main syncs Chief of Staff target, then Quick Chat sends message.
    await mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.syncFromMain)?.(makeMainEvent(), {
      target: { kind: 'chief', botId: 'bot-chief', hostId: 'local', name: 'Ava Chief' }
    })
    await mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.send)?.(qcEvent, {
      text: 'Summarize this report',
      includeContext: true
    })
    expect(mocks.sendToTrustedUI).toHaveBeenCalledWith(
      QUICK_CHAT_CHANNELS.dispatchToMain,
      expect.objectContaining({
        text: 'Summarize this report',
        target: expect.objectContaining({ kind: 'chief', botId: 'bot-chief' }),
        contextChip: expect.objectContaining({ appName: 'Chrome' })
      })
    )

    // Dismissing context chip clears it.
    const afterDismiss = (await mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.dismissContext)?.(
      qcEvent
    )) as { activeContext: unknown }
    expect(afterDismiss.activeContext).toBeNull()

    // Expand to main hides Quick Chat, reveals main window, and carries messages + draft.
    await mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.expand)?.(qcEvent, 'follow-up draft')
    expect(win.hide).toHaveBeenCalled()
    expect(mocks.safelyRevealWindow).toHaveBeenCalled()
    expect(mocks.mainWindowSend).toHaveBeenCalledWith(
      QUICK_CHAT_CHANNELS.expandInMain,
      expect.objectContaining({
        botId: 'bot-chief',
        draft: 'follow-up draft',
        messages: expect.arrayContaining([expect.objectContaining({ text: 'Summarize this report' })])
      })
    )

    // Dispose unregisters shortcut cleanly.
    disposeQuickChatLifecycle()
    expect(shortcutAdapter.unregister).toHaveBeenCalledWith(DEFAULT_QUICK_CHAT_SHORTCUT)
  })
})
