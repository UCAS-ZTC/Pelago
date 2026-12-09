import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { installConnectorHost, type ConnectorHost } from '../connector-cloud/connector-host-install'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { isPelagoCloudCompatEnabled } from '../startup/cloud-startup/pelago-cloud-compat-gate'

/** orcad's connector, quarantined behind opt-in Cloud Compatibility with live toggle reactivity. */
export function installOrcadConnector(
  runtime: OrcaRuntimeService,
  store: Store,
  registerCleanup: (cleanup: BackendServiceCleanup) => void
): { connect: () => void } {
  let stopping = false
  let connected = false
  let activeHost: ConnectorHost | null = null

  const sync = (): void => {
    if (stopping) {
      return
    }
    if (!isPelagoCloudCompatEnabled(store.getSettings())) {
      if (activeHost) {
        const previous = activeHost
        activeHost = null
        runtime.getConnectorCloud()?.fence()
        previous.stop()
      }
      return
    }
    if (!activeHost) {
      let installed: ConnectorHost | null = null
      installed = installConnectorHost({
        runtime,
        store,
        userDataPath: getAppEnvironment().getPath('userData'),
        kind: 'serve',
        isFenced: () =>
          stopping || !isPelagoCloudCompatEnabled(store.getSettings()) || activeHost !== installed
      })
      activeHost = installed
    }
    if (connected) {
      runtime.getConnectorCloud()?.connect()
    }
  }

  sync()
  const unsubscribe = store.onSettingsChanged((updates) => {
    if ('pelagoCloudCompatEnabled' in updates) {
      sync()
    }
  })

  return {
    // orcad applies no persisted proxy, so it connects once its RPC is up. Call it after RPC and
    // automations register their cleanups: cleanups run newest first, so the fence comes before both.
    connect: () => {
      connected = true
      registerCleanup(async () => {
        stopping = true
        unsubscribe()
        if (activeHost) {
          const current = activeHost
          activeHost = null
          runtime.getConnectorCloud()?.fence()
          current.stop()
        }
        // Records of which Slack drawing each bot shows get one bounded last try before exit.
        await runtime.bots.slackIcons.shownRecords.finalSave()
      })
      sync()
    }
  }
}
