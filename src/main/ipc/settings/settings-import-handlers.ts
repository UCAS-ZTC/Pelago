import { ipcMain } from 'electron'
import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import type { Store } from '../../persistence/loading-store/store'
import { previewGhosttyImport } from '../../ghostty/index'
import { previewKittyImport } from '../../kitty/index'
import { previewWarpThemeImport } from '../../warp-themes/index'

// Omitted sources fall back to each importer's auto-discovery default.
export function registerSettingsImportHandlers(
  store: Store,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('settings:previewGhosttyImport', 'main-only', (event, source?: unknown) =>
    previewGhosttyImport(store, source, event.sender)
  )
  trustedIpc.handle('settings:previewKittyImport', 'main-only', (event, source?: unknown) =>
    previewKittyImport(store, source, event.sender)
  )
  trustedIpc.handle('settings:previewWarpThemeImport', 'main-only', (event, source?: unknown) =>
    previewWarpThemeImport(store, source, event.sender)
  )
}
