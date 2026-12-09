import { getAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { MobileRelayStatus } from '../../shared/remote-runtime/relay/mobile-relay-status'
import type { Store } from '../persistence/loading-store/store'
import { installRelayHost, type RelayHost } from '../runtime/mobile-cloud-relay/relay-host-install'
import type { OrcaRuntimeRpcServer } from '../runtime/rpc/server/runtime-rpc'
import type { BackendServiceCleanup } from '../backend/service-composition'
import { isPelagoCloudCompatEnabled } from '../startup/cloud-startup/pelago-cloud-compat-gate'

export type OrcadRelay = Pick<RelayHost, 'accountChanged' | 'signOutStarted'> & {
  start: (rpc: OrcaRuntimeRpcServer) => void
}

/**
 * orcad's relay, as its own Orca account and keys, quarantined behind opt-in Cloud Compatibility
 * with live toggle reactivity when settings change.
 */
export function createOrcadRelay(
  registerCleanup: (cleanup: BackendServiceCleanup) => void,
  install: typeof installRelayHost = installRelayHost,
  store?: Pick<Store, 'getSettings' | 'onSettingsChanged'>
): OrcadRelay {
  let host: RelayHost | null = null
  let stopping = false
  let lastStatus: MobileRelayStatus | null = null
  let activeRpc: OrcaRuntimeRpcServer | null = null

  const sync = (): void => {
    if (stopping || !activeRpc) {
      return
    }
    if (!isPelagoCloudCompatEnabled(store?.getSettings())) {
      if (host) {
        const previous = host
        host = null
        previous.fence()
        previous.stop()
      }
      return
    }
    if (host) {
      return
    }
    const app = getAppEnvironment()
    const started = install({
      runtimeRpc: activeRpc,
      userDataPath: app.getPath('userData'),
      appVersion: app.getVersion(),
      // orcad applies no persisted proxy.
      whenNetworkReady: Promise.resolve(),
      isFenced: () => stopping || !isPelagoCloudCompatEnabled(store?.getSettings()),
      // No window shows it; the log is where an operator looks.
      onStatus: (status) => {
        if (status !== lastStatus) {
          lastStatus = status
          console.error(`[orcad] relay ${status}`)
        }
      }
    })
    host = started
  }

  return {
    accountChanged: () => host?.accountChanged(),
    signOutStarted: () => host?.signOutStarted(),
    // Call after RPC starts and automations register their cleanups: cleanups run newest first, so
    // the fence comes before both.
    start: (rpc) => {
      activeRpc = rpc
      sync()
      const unsubscribe = store?.onSettingsChanged((updates) => {
        if ('pelagoCloudCompatEnabled' in updates) {
          sync()
        }
      })
      registerCleanup(() => {
        stopping = true
        unsubscribe?.()
        if (host) {
          const current = host
          host = null
          current.fence()
          current.stop()
        }
      })
    }
  }
}
