import { getOrcaPushGatewayUrl } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { OrcaRuntimeRpcServer } from '../../runtime/rpc/server/runtime-rpc'
import { isPelagoCloudCompatEnabled } from './pelago-cloud-compat-gate'
import { mainProcessState as state } from '../main-process-state'

let pushSettingsUnsubscribe: (() => void) | null = null
let pushGeneration = 0

function syncDesktopPushService(runtimeRpc: OrcaRuntimeRpcServer): void {
  const runtime: OrcaRuntimeService | null = state.core.runtime
  if (!runtime) {
    console.warn('[push] Background push startup skipped: runtime not started')
    return
  }
  pushGeneration += 1
  const generation = pushGeneration
  if (!isPelagoCloudCompatEnabled(state.store?.getSettings())) {
    if (state.core.desktopPushService) {
      state.core.desktopPushService.stop()
      state.core.desktopPushService = null
    }
    return
  }
  if (state.core.desktopPushService) {
    return
  }
  void Promise.all([
    import('../../runtime/push/desktop-push-service'),
    import('../../notifications/execution-host-push-coverage')
  ])
    .then(([{ DesktopPushService }, { executionHostPushCoverage }]) => {
      if (
        state.isQuitting ||
        state.core.runtime !== runtime ||
        generation !== pushGeneration ||
        !isPelagoCloudCompatEnabled(state.store?.getSettings())
      ) {
        return
      }
      const pushService = DesktopPushService.create({
        runtime,
        runtimeRpc,
        gatewayUrl: getOrcaPushGatewayUrl(),
        coverage: executionHostPushCoverage
      })
      pushService?.start()
      state.core.desktopPushService = pushService
    })
    .catch((error) => {
      console.warn(
        '[push] Background push startup unavailable:',
        error instanceof Error ? error.message : String(error)
      )
    })
}

// Quarantined behind opt-in Cloud Compatibility so default local-first launches make zero gateway requests.
export function startDesktopPushService(runtimeRpc: OrcaRuntimeRpcServer): void {
  syncDesktopPushService(runtimeRpc)
  pushSettingsUnsubscribe?.()
  pushSettingsUnsubscribe =
    state.store?.onSettingsChanged((updates) => {
      if ('pelagoCloudCompatEnabled' in updates) {
        syncDesktopPushService(runtimeRpc)
      }
    }) ?? null
}
