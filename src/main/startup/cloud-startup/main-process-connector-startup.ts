import { ipcMain } from 'electron'
import { subscribeSystemResume } from '../../power/system-power-lifecycle'
import { join } from 'node:path'
import type { ConnectorCloud } from '../../connector-cloud/connector-cloud'
import {
  installConnectorHost,
  type ConnectorHost
} from '../../connector-cloud/connector-host-install'
import { registerLazyIpcHandleGroup } from '../../ipc/lazy-ipc-handle-group'
import { browserManager } from '../../browser/guest-lifecycle/manager/browser-manager'
import { installGoogleSetupHostWatch } from '../../google/google-setup-host-watch'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { isPelagoCloudCompatEnabled } from './pelago-cloud-compat-gate'
import { mainProcessState as state } from '../main-process-state'

let activeConnectorHost: ConnectorHost | null = null
let connectorResumeListenerInstalled = false
let connectorSettingsUnsubscribe: (() => void) | null = null
let connectorServeMode = false

function syncConnectorHost(connectOnEnable: boolean): void {
  const runtime = state.core.runtime
  const store = state.store
  if (!runtime || !store) {
    return
  }
  const enabled = isPelagoCloudCompatEnabled(store.getSettings())
  if (!enabled) {
    if (activeConnectorHost) {
      const previous = activeConnectorHost
      activeConnectorHost = null
      mainProcessConnectorCloud()?.fence()
      previous.stop()
    }
    return
  }
  if (activeConnectorHost) {
    return
  }
  let installed: ConnectorHost | null = null
  installed = installConnectorHost({
    runtime,
    store,
    userDataPath: getProfileUserDataPath(),
    kind: connectorServeMode ? 'serve' : 'desktop',
    isFenced: () =>
      state.isQuitting ||
      !isPelagoCloudCompatEnabled(store.getSettings()) ||
      activeConnectorHost !== installed
  })
  activeConnectorHost = installed
  if (connectOnEnable) {
    connectMainProcessConnectorCloud()
  }
}

/**
 * Registers local setup/avatar IPC handlers immediately and quarantines upstream cloud connector
 * startup behind opt-in Cloud Compatibility (with live toggle reactivity).
 */
export function installMainProcessConnectorCloud(serve: boolean): void {
  if (!state.core.runtime || !state.store) {
    return
  }
  connectorServeMode = serve
  const runtime = state.core.runtime
  const userDataPath = getProfileUserDataPath()
  syncConnectorHost(false)
  // `orca serve` runs agents too, with its own offscreen browser or a paired desktop's.
  installGoogleSetupHostWatch(runtime, {
    setStandingDownloadClaim: (resolver) => browserManager.setStandingDownloadClaim(resolver),
    getWorktreeIdForTab: (id) => browserManager.getWorktreeIdForTab(id),
    keyStagingDir: join(userDataPath, 'google-setup-keys')
  })
  connectorSettingsUnsubscribe?.()
  connectorSettingsUnsubscribe = state.store.onSettingsChanged((updates) => {
    if ('pelagoCloudCompatEnabled' in updates) {
      syncConnectorHost(true)
    }
  })
  if (serve) {
    return
  }
  if (!connectorResumeListenerInstalled) {
    connectorResumeListenerInstalled = true
    subscribeSystemResume(() => {
      if (isPelagoCloudCompatEnabled(state.store?.getSettings())) {
        activeConnectorHost?.refreshLinearLogins()
      }
    })
  }
  const googleSetupChannels = [
    'googleSetup:pickClientFile',
    'googleSetup:saveAppFile',
    'googleSetup:watchDownloads',
    'googleSetup:stopWatchingDownloads',
    'googleSetup:findDownloadedKey'
  ] as const
  for (const channel of googleSetupChannels) {
    ipcMain.removeHandler(channel)
  }
  registerLazyIpcHandleGroup(googleSetupChannels, async (ipc) => {
    const { registerGoogleSetupHandlers } = await import('../../ipc/google-setup')
    registerGoogleSetupHandlers(ipc)
  })
  ipcMain.removeHandler('slackHandOff:redeem')
  registerLazyIpcHandleGroup(['slackHandOff:redeem'], async (ipc) => {
    const { registerSlackHandOffHandlers } = await import('../../ipc/slack-hand-off')
    registerSlackHandOffHandlers(() => runtime.getConnectorCloud(), ipc)
  })
  const avatarGenerationChannels = [
    'avatarGeneration:capability',
    'avatarGeneration:generate',
    'avatarGeneration:cancel'
  ] as const
  for (const channel of avatarGenerationChannels) {
    ipcMain.removeHandler(channel)
  }
  registerLazyIpcHandleGroup(avatarGenerationChannels, async (ipc) => {
    const { registerAvatarGenerationHandlers } =
      await import('../../avatar-generation/avatar-generation-ipc')
    registerAvatarGenerationHandlers(() => runtime.getCommitMessageAgentEnvironmentResolvers(), ipc)
  })
}

/** This process's connector, for the startup, auth and quit hooks. */
export function mainProcessConnectorCloud(): ConnectorCloud | null {
  return state.core.runtime?.getConnectorCloud() ?? null
}

/** Quit and relaunch: the relay host and the connector stop taking cloud work before teardown. */
export function fenceMainProcessCloudOnQuit(): void {
  state.core.relayHost?.fence()
  mainProcessConnectorCloud()?.fence()
}

// Registered with the relay; like it, the first request waits for the persisted proxy.
export function connectMainProcessConnectorCloud(): void {
  if (!isPelagoCloudCompatEnabled(state.store?.getSettings())) {
    return
  }
  void state.initialProxyApplicationReady.then(() => {
    if (isPelagoCloudCompatEnabled(state.store?.getSettings())) {
      mainProcessConnectorCloud()?.connect()
    }
  })
}
