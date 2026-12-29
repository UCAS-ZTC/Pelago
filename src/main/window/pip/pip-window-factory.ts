// Non-stealing BrowserWindow factory for PiP Agent Monitor cards (`focusable: false` + `showInactive()`).
import { app, BrowserWindow, nativeTheme } from 'electron'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import { desktopPreloadPath, desktopRendererHtmlPath } from '../desktop-bundle-paths'
import { isBackgroundLaunch } from '../activation/foreground-activation-policy'
import { resolveInitialWindowBackgroundColor } from '../presentation/window-material-options'
import { installPrivilegedWindowNavigationPolicy } from '../security/privileged-window-navigation'
import { isWindowDevToolsEnabled } from '../security/window-devtools-policy'
import { sharedPreloadWindowArguments } from '../shared-preload-window-arguments'
import {
  PIP_CHANNELS,
  type PipMonitorWindowSnapshot
} from '../../../shared/window-surfaces/pip-monitor-types'
import { registerPipMonitorWebContents, unregisterPipMonitorWebContents } from './pip-ipc-trust'
import type { PipStackSlotBounds } from './pip-stack-layout'

const PIP_PARTITION = 'pelago-pip-monitor'

export function createPipMonitorWindow(options: {
  id: string
  bounds: PipStackSlotBounds
  nativeSettings: NativeSettingsProjection | null
  getSnapshot: () => PipMonitorWindowSnapshot | null
  onClosed: (win: BrowserWindow) => void
}): BrowserWindow {
  const { id, bounds, nativeSettings, getSnapshot, onClosed } = options
  const settings = nativeSettings?.getSettings()
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 240,
    minHeight: 160,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    // Non-stealing invariant: PiP monitor MUST NOT steal keyboard or mouse focus.
    focusable: false,
    show: false,
    hasShadow: true,
    roundedCorners: true,
    backgroundColor: resolveInitialWindowBackgroundColor(
      settings?.theme,
      nativeTheme.shouldUseDarkColors,
      settings?.appearanceBuiltInPalette
    ),
    title: 'Pelago Agent Monitor',
    webPreferences: {
      preload: desktopPreloadPath(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      devTools: isWindowDevToolsEnabled({ isPackaged: app.isPackaged }),
      partition: PIP_PARTITION,
      additionalArguments: [
        ...sharedPreloadWindowArguments(),
        '--pelago-floating-surface=pip'
      ]
    }
  })

  installPrivilegedWindowNavigationPolicy(win.webContents)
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
  registerPipMonitorWebContents(wcId, id)

  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) {
      // Strictly non-stealing reveal across Windows, macOS, and Linux; none at all in a background launch.
      if (!isBackgroundLaunch()) {
        win.showInactive()
      }
      const snap = getSnapshot()
      if (snap && !win.webContents.isDestroyed()) {
        win.webContents.send(PIP_CHANNELS.snapshotChanged, snap)
      }
    }
  })

  win.on('closed', () => {
    unregisterPipMonitorWebContents(wcId)
    onClosed(win)
  })

  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    const encoded = encodeURIComponent(id)
    void win.loadURL(
      `${process.env.ELECTRON_RENDERER_URL}/popout.html?surface=pip&monitorId=${encoded}`
    )
  } else {
    void win.loadFile(desktopRendererHtmlPath('popout.html'), {
      query: { surface: 'pip', monitorId: id }
    })
  }
  return win
}
