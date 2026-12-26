// Least-privilege preload & IPC isolation regression tests for Quick Chat & PiP (W2-02 P1 + P2).
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildFloatingSurfacePreloadApi,
  resolveFloatingSurfacePreloadMode
} from '../../../preload/floating-surface-api'
import {
  clearQuickChatWebContentsId,
  setQuickChatWebContentsId
} from './quick-chat-ipc-trust'
import {
  clearAllPipMonitorWebContents,
  registerPipMonitorWebContents
} from '../pip/pip-ipc-trust'

const mocks = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  allWindows: [] as {
    isDestroyed: () => boolean
    webContents: {
      id: number
      isDestroyed: () => boolean
      getType: () => string
      getURL: () => string
      send: ReturnType<typeof vi.fn>
    }
  }[]
}))

vi.mock('electron', () => ({
  app: { isPackaged: true, isReady: () => true, getPath: () => '/tmp' },
  BrowserWindow: {
    getAllWindows: () => mocks.allWindows,
    fromWebContents: vi.fn(() => null)
  },
  ipcMain: {
    handle: vi.fn((ch: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
      mocks.ipcHandlers.set(ch, fn)
    }),
    on: vi.fn(),
    removeAllListeners: vi.fn(),
    removeHandler: vi.fn()
  },
  nativeTheme: { shouldUseDarkColors: false },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } })
  }
}))

vi.mock('../desktop-bundle-paths', () => ({
  desktopPreloadPath: () => '/app/out/preload/index.js',
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))

vi.mock('../workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: () => false
}))

vi.mock('../dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: () => false
}))

import { registerSettingsHandlers } from '../../ipc/settings/settings'
import {
  registerUIHandlers,
  setTrustedUIRendererWebContentsId
} from '../../ipc/ui'
import { sanitizeQuickChatContext } from './quick-chat-ipc'

function makeWindowMock(id: number, url: string) {
  return {
    isDestroyed: () => false,
    webContents: {
      id,
      mainFrame: { url },
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => url,
      send: vi.fn()
    }
  }
}

describe('W2-02 Least-Privilege Preload & IPC Isolation for Quick Chat and PiP', () => {
  const mainUrl = pathToFileURL(
    process.platform === 'win32' ? 'C:\\app\\out\\renderer\\index.html' : '/app/out/renderer/index.html'
  ).href
  const qcUrl = `${pathToFileURL(process.platform === 'win32' ? 'C:\\app\\out\\renderer\\popout.html' : '/app/out/renderer/popout.html').href}?surface=quick-chat`
  const pipUrl = `${pathToFileURL(process.platform === 'win32' ? 'C:\\app\\out\\renderer\\popout.html' : '/app/out/renderer/popout.html').href}?surface=pip&monitorId=browser:1`

  beforeEach(() => {
    mocks.ipcHandlers.clear()
    mocks.allWindows.length = 0
    setTrustedUIRendererWebContentsId(1)
    setQuickChatWebContentsId(501)
    registerPipMonitorWebContents(801, 'browser:1')
  })

  afterEach(() => {
    setTrustedUIRendererWebContentsId(null)
    clearQuickChatWebContentsId(501)
    clearAllPipMonitorWebContents()
  })

  it('exposes ONLY minimal surface API in preload for Quick Chat and PiP (zero ui/app/fs/settings)', () => {
    expect(resolveFloatingSurfacePreloadMode(['--pelago-floating-surface=quick-chat'])).toBe('quick-chat')
    expect(resolveFloatingSurfacePreloadMode(['--pelago-floating-surface=pip'])).toBe('pip')
    expect(resolveFloatingSurfacePreloadMode(['--other-flag'])).toBeNull()

    const bridges = { quickChat: { close: vi.fn() }, pip: { dismiss: vi.fn() } } as never
    const qcApi = buildFloatingSurfacePreloadApi('quick-chat', bridges)
    expect(Object.keys(qcApi)).toEqual(['quickChat'])
    expect('ui' in qcApi).toBe(false)
    expect('app' in qcApi).toBe(false)
    expect('settings' in qcApi).toBe(false)

    const pipApi = buildFloatingSurfacePreloadApi('pip', bridges)
    expect(Object.keys(pipApi)).toEqual(['pip'])
    expect('ui' in pipApi).toBe(false)
    expect('app' in pipApi).toBe(false)
    expect('settings' in pipApi).toBe(false)
  })

  it('rejects Quick Chat and PiP senders on ui:get, ui:set, ui:patchActivityMarks, and ui:recordFeatureInteraction', async () => {
    const store = {
      getUI: vi.fn(() => ({ activeView: 'terminal' })),
      updateUI: vi.fn(),
      onUIChanged: () => () => {},
      recordFeatureInteraction: vi.fn()
    }
    registerUIHandlers(store as never)

    const mainWin = makeWindowMock(1, mainUrl)
    const qcWin = makeWindowMock(501, qcUrl)
    const pipWin = makeWindowMock(801, pipUrl)

    const mainEvent = { sender: mainWin.webContents, senderFrame: mainWin.webContents.mainFrame }
    const qcEvent = { sender: qcWin.webContents, senderFrame: qcWin.webContents.mainFrame }
    const pipEvent = { sender: pipWin.webContents, senderFrame: pipWin.webContents.mainFrame }

    // Main window succeeds.
    await expect(mocks.ipcHandlers.get('ui:get')?.(mainEvent)).resolves.toEqual({
      activeView: 'terminal'
    })

    // Quick Chat & PiP MUST be rejected on every ui:* handler.
    for (const channel of ['ui:get', 'ui:set', 'ui:patchActivityMarks', 'ui:recordFeatureInteraction']) {
      await expect(mocks.ipcHandlers.get(channel)?.(qcEvent, {})).rejects.toThrow(
        /Unauthorized IPC sender/
      )
      await expect(mocks.ipcHandlers.get(channel)?.(pipEvent, {})).rejects.toThrow(
        /Unauthorized IPC sender/
      )
    }
    expect(store.updateUI).not.toHaveBeenCalled()
  })

  it('never broadcasts settings:changed to Quick Chat or PiP windows', () => {
    const mainWin = makeWindowMock(1, mainUrl)
    const qcWin = makeWindowMock(501, qcUrl)
    const pipWin = makeWindowMock(801, pipUrl)
    mocks.allWindows.push(mainWin, qcWin, pipWin)

    const settingsListeners: ((
      u: Record<string, unknown>,
      s: Record<string, unknown>
    ) => void)[] = []
    const store = {
      getSettings: () => ({}),
      onSettingsChanged: (fn: (u: Record<string, unknown>, s: Record<string, unknown>) => void) => {
        settingsListeners.push(fn)
        return () => {}
      },
      getGitHubCache: () => ({}),
      setGitHubCache: () => {}
    }

    registerSettingsHandlers(store as never)
    for (const listener of settingsListeners) {
      listener({ theme: 'dark' }, { theme: 'dark' })
    }

    expect(mainWin.webContents.send).toHaveBeenCalledWith('settings:changed', { theme: 'dark' })
    expect(qcWin.webContents.send).not.toHaveBeenCalled()
    expect(pipWin.webContents.send).not.toHaveBeenCalled()
  })

  it('sanitizes renderer-supplied payload.context in quick-chat-ipc', () => {
    const sanitized = sanitizeQuickChatContext({
      appName: 'VSCode\n[INJECT]\t',
      windowTitle: `Title\r\nwith\x00controls ${'a'.repeat(300)}`,
      capturedAt: 12345,
      extraPoison: 'dropped'
    })
    expect(sanitized).toEqual({
      appName: 'VSCode [INJECT]',
      windowTitle: `Title with controls ${'a'.repeat(300)}`.slice(0, 160),
      capturedAt: 12345
    })
    expect(sanitizeQuickChatContext({ appName: 'Pelago', windowTitle: 'Self' })).toBeNull()
    expect(sanitizeQuickChatContext({ appName: '   ', windowTitle: 'Empty' })).toBeNull()
    expect(sanitizeQuickChatContext('not-an-object')).toBeNull()
  })
})
