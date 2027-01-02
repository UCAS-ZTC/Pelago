import { ipcMain, powerMonitor, session, shell } from 'electron'
import { setOldFolderTrash } from '../data-move/data-move-old-folder'
import { setPtyHostBindings } from '../ipc/pty/pty-host-bindings'
import { electronRuntimeDesktopSurface } from './electron-runtime-desktop-surface'
import { setRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import { installElectronBrowserCommands } from './electron-browser-commands'
import { electronHttpClient } from './electron-http-client'
import { setMainHttpClient } from '../network/http-client'
import { setSpeechServiceFactoriesLoader } from '../speech/speech-runtime-service'
import { setWorktreeWatcherRemoval } from '../workspaces/removal/worktree-watcher-removal'
import { desktopWorktreeWatcherRemoval } from '../ipc/filesystem/watchers/filesystem-watcher'
import { setDefaultProxySessionResolver } from '../network/electron-default-proxy-session'
import { setHostDynamicWebRenderer } from '../pelago-direct/pelago-direct-web-render'
import { setHostControlledBrowserBridge } from '../pelago-direct/pelago-direct-browser-port'
import { setHostPdfPageRasterizer } from '../pelago-grounding/pelago-pdf-rasterizer'
import { electronControlledBrowserBridge } from './electron-controlled-browser'
import { renderDynamicWebPageWithElectron } from './electron-offscreen-web-render'
import {
  installElectronHeavyWorkerHost,
  installElectronJournalReaderHost
} from './electron-utility-worker-hosts'

export function installElectronNativeServices(): void {
  // Bind PTY IPC/power at process scope: headless serve has no window yet and must not register no-op handlers.
  setPtyHostBindings({ ipc: ipcMain, power: powerMonitor })
  // Node hosts omit desktop surfaces and route notifications to paired clients instead.
  setRuntimeDesktopSurface(electronRuntimeDesktopSurface)
  // Install Chromium browser commands only in Electron; Node hosts advertise no browser capability and reject those RPCs.
  installElectronBrowserCommands()
  // Electron consults default-session proxy config; Node hosts use environment only.
  setDefaultProxySessionResolver(() => session.defaultSession)
  // Desktop integrations use Chromium networking; Node differs in proxy environment and user agent.
  setMainHttpClient(electronHttpClient)
  // Only Electron supplies streaming speech services; other hosts reject speech calls.
  setSpeechServiceFactoriesLoader(() =>
    import('./electron-speech-services').then((module) => module.electronSpeechServiceFactories)
  )
  setWorktreeWatcherRemoval(desktopWorktreeWatcherRemoval)
  // Desktop supplies ephemeral offscreen Chromium rendering for JS/SPA pages; headless Node falls back gracefully.
  setHostDynamicWebRenderer(renderDynamicWebPageWithElectron)
  // Desktop supplies the isolated `persist:pelago-bot-browser` controlled browser engine & Owner Login window.
  setHostControlledBrowserBridge(electronControlledBrowserBridge)
  // Desktop supplies zero-network offscreen PDF page rasterization for scanned PDF Vision OCR fallback (lazy-loaded).
  setHostPdfPageRasterizer((req) =>
    import('./electron-offscreen-pdf-rasterizer').then((module) =>
      module.rasterizePdfPagesWithElectron(req)
    )
  )
  // The old data folders go into the recycle bin; only the desktop has one.
  setOldFolderTrash((path) => shell.trashItem(path))
  installElectronJournalReaderHost()
  installElectronHeavyWorkerHost()
}
