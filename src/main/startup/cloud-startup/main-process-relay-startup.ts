import { app } from 'electron'
import { subscribeSystemResume } from '../../power/system-power-lifecycle'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { installRelayHost } from '../../runtime/mobile-cloud-relay/relay-host-install'
import { isPelagoCloudCompatEnabled } from './pelago-cloud-compat-gate'
import { publishDesktopRelayStatus } from './main-process-relay-status'
import { mainProcessState as state } from '../main-process-state'

let relayResumeListenerInstalled = false
let relaySettingsUnsubscribe: (() => void) | null = null

function syncMainProcessRelayHost(runtimeRpc: OrcaRuntimeRpcServer): void {
  const enabled = isPelagoCloudCompatEnabled(state.store?.getSettings())
  if (!enabled) {
    if (state.core.relayHost) {
      state.core.relayHost.stop()
      state.core.relayHost = null
      publishDesktopRelayStatus('offline')
    }
    return
  }
  if (state.core.relayHost) {
    return
  }
  state.core.relayHost = installRelayHost({
    runtimeRpc,
    userDataPath: getProfileUserDataPath(),
    appVersion: app.getVersion(),
    whenNetworkReady: state.initialProxyApplicationReady,
    isFenced: () => state.isQuitting || !isPelagoCloudCompatEnabled(state.store?.getSettings()),
    onStatus: publishDesktopRelayStatus
  })
}

/**
 * The desktop's or Electron `orca serve`'s relay, as this process's own Orca account, so phones
 * reach it without a direct path. Quarantined behind opt-in Cloud Compatibility until enabled.
 */
export function startMainProcessRelayService(runtimeRpc: OrcaRuntimeRpcServer): void {
  syncMainProcessRelayHost(runtimeRpc)
  if (!relayResumeListenerInstalled) {
    relayResumeListenerInstalled = true
    subscribeSystemResume(() => {
      if (isPelagoCloudCompatEnabled(state.store?.getSettings())) {
        state.core.relayHost?.ensureLive()
      }
    })
  }
  relaySettingsUnsubscribe?.()
  relaySettingsUnsubscribe =
    state.store?.onSettingsChanged((updates) => {
      if ('pelagoCloudCompatEnabled' in updates) {
        syncMainProcessRelayHost(runtimeRpc)
      }
    }) ?? null
}
