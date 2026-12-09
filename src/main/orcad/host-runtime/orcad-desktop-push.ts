import process from 'node:process'
import { getAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { Store } from '../../persistence/loading-store/store'
import { DesktopPushService } from '../../runtime/push/desktop-push-service'
import { resolvePushGatewayOrigin } from '../../runtime/push/push-gateway-origin'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { isPelagoCloudCompatEnabled } from '../../startup/cloud-startup/pelago-cloud-compat-gate'

/** Phones register push tokens with this host when opt-in Cloud Compatibility is enabled. */
export function startOrcadDesktopPushService(
  runtime: OrcaRuntimeService,
  runtimeRpc: OrcaRuntimeRpcServer,
  store?: Pick<Store, 'getSettings' | 'onSettingsChanged'>
): void {
  let pushService: DesktopPushService | null = null
  let stopped = false

  const sync = (): void => {
    if (stopped) {
      return
    }
    if (!isPelagoCloudCompatEnabled(store?.getSettings())) {
      pushService?.stop()
      pushService = null
      return
    }
    if (pushService) {
      return
    }
    pushService = DesktopPushService.create({
      runtime,
      runtimeRpc,
      gatewayUrl: resolvePushGatewayOrigin(process.env, getAppEnvironment().isPackaged())
    })
    pushService?.start()
  }

  sync()
  const unsubscribe = store?.onSettingsChanged((updates) => {
    if ('pelagoCloudCompatEnabled' in updates) {
      sync()
    }
  })
  getAppEnvironment().onWillQuit(() => {
    stopped = true
    unsubscribe?.()
    pushService?.stop()
    pushService = null
  })
}
