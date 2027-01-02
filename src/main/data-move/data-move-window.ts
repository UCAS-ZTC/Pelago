// The small window of the data move. It has no preload and no rights: the main process hands it a view,
// and a click comes back as the fragment of its own address.
import { app, BrowserWindow, nativeTheme, session } from 'electron'
import {
  DATA_MOVE_ACTS,
  DATA_MOVE_SHOW,
  type DataMoveAct,
  type DataMoveView
} from '../../shared/app-lifecycle/data-move-view'
import { desktopRendererHtmlPath } from '../window/desktop-bundle-paths'
import { resolveInitialWindowBackgroundColor } from '../window/presentation/window-material-options'
import { installPrivilegedWindowNavigationPolicy } from '../window/security/privileged-window-navigation'

const PAGE = 'data-move.html'

export type DataMoveWindow = {
  show: (view: DataMoveView) => void
  nextAct: (waitMs?: number) => Promise<DataMoveAct | null>
  onAct: (listener: (act: DataMoveAct) => void) => () => void
  focus: () => void
  close: () => void
}

const isAct = (value: string): value is DataMoveAct => DATA_MOVE_ACTS.some((act) => act === value)

export async function openDataMoveWindow(): Promise<DataMoveWindow> {
  const window = new BrowserWindow({
    width: 480,
    height: 320,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    autoHideMenuBar: true,
    show: false,
    title: 'Pelago',
    backgroundColor: resolveInitialWindowBackgroundColor(
      undefined,
      nativeTheme.shouldUseDarkColors
    ),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      devTools: !app.isPackaged,
      session: session.fromPartition('pelago-data-move')
    }
  })
  window.removeMenu()
  installPrivilegedWindowNavigationPolicy(window.webContents)
  window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
    callback(false)
  )
  const listeners = new Set<(act: DataMoveAct) => void>()
  const hear = (act: DataMoveAct): void => {
    // A listener may take itself away while it hears.
    Array.from(listeners).forEach((listener) => listener(act))
  }
  window.webContents.on('did-navigate-in-page', (_event, url) => {
    // `#start-3`: the number makes the same button count twice.
    const act = new URL(url).hash.slice(1).replace(/-\d+$/, '')
    if (isAct(act)) {
      hear(act)
    }
  })
  let isClosing = false
  window.on('close', (event) => {
    if (!isClosing) {
      // The work has to come to a clean stop first; the guide closes the window.
      event.preventDefault()
      hear('later')
    }
  })
  await (!app.isPackaged && process.env.ELECTRON_RENDERER_URL
    ? window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${PAGE}`)
    : window.loadFile(desktopRendererHtmlPath(PAGE)))
  const onAct: DataMoveWindow['onAct'] = (listener) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }
  return {
    show: (view) => {
      if (window.isDestroyed()) {
        return
      }
      void window.webContents
        .executeJavaScript(`window.${DATA_MOVE_SHOW}?.(${JSON.stringify(view)})`)
        .catch(() => {})
      if (!window.isVisible()) {
        window.show()
      }
    },
    onAct,
    nextAct: (waitMs) =>
      new Promise((resolve) => {
        const stop = onAct((act) => {
          stop()
          clearTimeout(timer)
          resolve(act)
        })
        const timer = waitMs
          ? setTimeout(() => {
              stop()
              resolve(null)
            }, waitMs)
          : undefined
      }),
    focus: () => {
      if (!window.isDestroyed()) {
        window.show()
        window.focus()
      }
    },
    close: () => {
      isClosing = true
      if (!window.isDestroyed()) {
        window.destroy()
      }
    }
  }
}
