import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../../renderer-requests/main-renderer-sender-trust'
import type { IpcHandleRegistrar } from '../../lazy-ipc-handle-group'
import {
  BrowserClientHostPlacementPreparationRequest,
  type BrowserPageCreationPlacement
} from '../../../../shared/browser/client-hosting/browser-client-host-placement'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { prepareRuntimeEnvironmentBrowserPlacement } from './runtime-environment-browser-placement'

export function registerRuntimeEnvironmentBrowserClientHostHandler(
  options: {
    getUserDataPath: () => string
    getSettings: () => Pick<GlobalSettings, 'browserClientHostedRemoteEnabled'>
  },
  ipc: IpcHandleRegistrar = ipcMain
): void {
  createTrustedIpcRegistrar(ipc).handle(
    'runtimeEnvironments:prepareBrowserClientHostPlacement',
    'main-only',
    async (_event, input: unknown): Promise<BrowserPageCreationPlacement> => {
      const args = BrowserClientHostPlacementPreparationRequest.parse(input)
      const userDataPath = options.getUserDataPath()
      return prepareRuntimeEnvironmentBrowserPlacement(userDataPath, {
        ...args,
        enabled: options.getSettings().browserClientHostedRemoteEnabled !== false
      })
    }
  )
}
