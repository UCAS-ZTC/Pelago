// Borderless, always-on-top, Nebula Aura synced floating BrowserWindow for Global Quick Chat ("Ask Chief").
import { app, BrowserWindow, nativeTheme, screen, type Rectangle } from 'electron'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import { desktopPreloadPath, desktopRendererHtmlPath } from '../desktop-bundle-paths'
import { resolveInitialWindowBackgroundColor } from '../presentation/window-material-options'
import { installPrivilegedWindowNavigationPolicy } from '../security/privileged-window-navigation'
import { isWindowDevToolsEnabled } from '../security/window-devtools-policy'
import { sharedPreloadWindowArguments } from '../shared-preload-window-arguments'
import { clearQuickChatWebContentsId, setQuickChatWebContentsId } from './quick-chat-ipc-trust'

export const QUICK_CHAT_WIDTH = 540
export const QUICK_CHAT_HEIGHT = 380
const QUICK_CHAT_PARTITION = 'pelago-quick-chat'
const SCREEN_MARGIN = 24

let quickChatWindow: BrowserWindow | null = null

export function getQuickChatWindow(): BrowserWindow | null {
  return quickChatWindow &&
    !quickChatWindow.isDestroyed() &&
    !quickChatWindow.webContents.isDestroyed()
    ? quickChatWindow
    : null
}

/** Computes centered position on the cursor's active display, clamped safely inside workArea. */
export function computeQuickChatBounds(
  workArea: Rectangle,
  width = QUICK_CHAT_WIDTH,
  height = QUICK_CHAT_HEIGHT
): Rectangle {
  const clampedW = Math.min(width, Math.max(320, workArea.width - SCREEN_MARGIN * 2))
  const clampedH = Math.min(height, Math.max(240, workArea.height - SCREEN_MARGIN * 2))
  const x = Math.round(workArea.x + (workArea.width - clampedW) / 2)
  // Slightly above vertical center (Spotlight/launcher ergonomics) while keeping full visibility.
  const preferredY = Math.round(workArea.y + Math.max(SCREEN_MARGIN, (workArea.height - clampedH) * 0.32))
  const maxY = workArea.y + workArea.height - clampedH - SCREEN_MARGIN
  const y = Math.max(workArea.y + SCREEN_MARGIN, Math.min(preferredY, maxY))
  return { x, y, width: clampedW, height: clampedH }
}

function resolveActiveDisplayWorkArea(): Rectangle {
  try {
    const cursor = screen.getCursorScreenPoint()
    return screen.getDisplayNearestPoint(cursor).workArea
  } catch {
    try {
      return screen.getPrimaryDisplay().workArea
    } catch {
      return { x: 0, y: 0, width: 1280, height: 800 }
    }
  }
}

function loadQuickChatPage(win: BrowserWindow): void {
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(`${process.env.ELECTRON_RENDERER_URL}/popout.html?surface=quick-chat`)
  } else {
    void win.loadFile(desktopRendererHtmlPath('popout.html'), {
      query: { surface: 'quick-chat' }
    })
  }
}

export function ensureQuickChatWindow(
  nativeSettings: NativeSettingsProjection | null,
  hooks: { onReadyToShow?: (win: BrowserWindow) => void; onClosed?: () => void } = {}
): BrowserWindow {
  const existing = getQuickChatWindow()
  if (existing) {
    return existing
  }

  const bounds = computeQuickChatBounds(resolveActiveDisplayWorkArea())
  const settings = nativeSettings?.getSettings()
  const win = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    x: bounds.x,
    y: bounds.y,
    minWidth: 420,
    minHeight: 280,
    frame: false,
    resizable: true,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    roundedCorners: true,
    show: false,
    backgroundColor: resolveInitialWindowBackgroundColor(
      settings?.theme,
      nativeTheme.shouldUseDarkColors,
      settings?.appearanceBuiltInPalette
    ),
    title: 'Pelago — Ask Chief',
    webPreferences: {
      preload: desktopPreloadPath(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      devTools: isWindowDevToolsEnabled({ isPackaged: app.isPackaged }),
      partition: QUICK_CHAT_PARTITION,
      additionalArguments: [
        ...sharedPreloadWindowArguments(),
        '--pelago-floating-surface=quick-chat'
      ]
    }
  })

  installPrivilegedWindowNavigationPolicy(win.webContents)
  // Isolated partition must explicitly deny all browser permissions by default.
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false)
  )
  win.webContents.session.setPermissionCheckHandler(() => false)

  if (process.platform === 'darwin') {
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true
    })
    win.setAlwaysOnTop(true, 'floating')
  }

  const wcId = win.webContents.id
  quickChatWindow = win
  setQuickChatWebContentsId(wcId)

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      hooks.onReadyToShow?.(win)
    }
  })

  win.on('closed', () => {
    clearQuickChatWebContentsId(wcId)
    if (quickChatWindow === win) {
      quickChatWindow = null
    }
    hooks.onClosed?.()
  })

  loadQuickChatPage(win)
  return win
}

export function showQuickChatWindowNearCursor(
  nativeSettings: NativeSettingsProjection | null,
  onReady?: () => void
): BrowserWindow {
  const existing = getQuickChatWindow()
  const bounds = computeQuickChatBounds(resolveActiveDisplayWorkArea())
  if (existing) {
    existing.setBounds(bounds)
    existing.show()
    existing.focus()
    onReady?.()
    return existing
  }

  return ensureQuickChatWindow(nativeSettings, {
    onReadyToShow: (win) => {
      win.setBounds(computeQuickChatBounds(resolveActiveDisplayWorkArea()))
      win.show()
      win.focus()
      onReady?.()
    }
  })
}

export function hideQuickChatWindow(): void {
  const win = getQuickChatWindow()
  if (win && win.isVisible()) {
    win.hide()
  }
}

export function disposeQuickChatWindow(): void {
  const win = quickChatWindow
  quickChatWindow = null
  if (!win || win.isDestroyed()) {
    return
  }
  clearQuickChatWebContentsId(win.webContents.id)
  win.destroy()
}
