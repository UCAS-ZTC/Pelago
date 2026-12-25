import { app, ipcMain } from 'electron'
import type {
  ReleaseBuildListResult,
  UpdateCheckOptions
} from '../../../shared/updater/update-status-types'
import { RELEASE_CHANNELS, type ReleaseChannel } from '../../../shared/updater/release-channel'
import { createTrustedIpcRegistrar } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import { updaterErrorMessage } from './updater-coded-error'
import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { getLoadedUpdateStatus, loadUpdaterService } from '../updater-service-slot'
import { ensureAutoUpdaterConfigured } from './main-window-updater'

const UPDATER_IPC_CHANNELS = [
  'updater:getStatus',
  'updater:getVersion',
  'updater:check',
  'updater:download',
  'updater:quitAndInstall',
  'updater:dismissNudge',
  'updater:dismissAvailableUpdate',
  'updater:snoozeRequiredUpdate',
  'updater:getLinuxPackageInstallInstructions',
  'updater:showLinuxPackage',
  'updater:listBuilds'
] as const

export function registerUpdaterHandlers(): void {
  for (const channel of UPDATER_IPC_CHANNELS) {
    ipcMain.removeHandler(channel)
  }

  const trustedIpc = createTrustedIpcRegistrar(ipcMain)
  trustedIpc.handle('updater:getStatus', 'all-trusted-ui', () => getLoadedUpdateStatus())
  trustedIpc.handle('updater:getVersion', 'all-trusted-ui', () => app.getVersion())
  trustedIpc.handle('updater:check', 'main-only', async (_event, options?: UpdateCheckOptions) => {
    await ensureAutoUpdaterConfigured()
    return (await loadUpdaterService()).checkForUpdatesFromMenu(options)
  })
  trustedIpc.handle('updater:download', 'main-only', async () =>
    (await loadUpdaterService()).downloadUpdate()
  )
  trustedIpc.handle('updater:quitAndInstall', 'main-only', async () =>
    (await loadUpdaterService()).quitAndInstall()
  )
  trustedIpc.handle('updater:dismissNudge', 'main-only', async () =>
    (await loadUpdaterService()).dismissNudge()
  )
  trustedIpc.handle('updater:dismissAvailableUpdate', 'main-only', async () =>
    (await loadUpdaterService()).dismissAvailableUpdate()
  )
  trustedIpc.handle('updater:snoozeRequiredUpdate', 'main-only', async () =>
    (await loadUpdaterService()).snoozeRequiredUpdate()
  )
  // Package paths/native reveal belong only to the current trusted main renderer; refuse guests, popouts and stale/utility windows.
  trustedIpc.handle('updater:getLinuxPackageInstallInstructions', 'main-only', async () =>
    (await loadUpdaterService()).getLinuxPackageInstallInstructions()
  )
  trustedIpc.handle('updater:showLinuxPackage', 'main-only', async () =>
    (await loadUpdaterService()).showLinuxPackage()
  )
  trustedIpc.handle(
    'updater:listBuilds',
    'main-only',
    async (
      _event,
      channel: ReleaseChannel,
      options?: { force?: boolean }
    ): Promise<ReleaseBuildListResult> => {
      if (!RELEASE_CHANNELS.includes(channel)) {
        return { ok: false, channel, ...updaterCodedMessage('unknownReleaseChannel', { channel }) }
      }
      try {
        return {
          ok: true,
          channel,
          builds: await (
            await loadUpdaterService()
          ).listAvailableReleaseBuilds(channel, { force: options?.force === true })
        }
      } catch (error) {
        // Return expected network/rate-limit failures as data for the build picker.
        return { ok: false, channel, ...updaterErrorMessage(error) }
      }
    }
  )
}
