import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { sanitizeOnboardingUpdate } from '../persistence/applying-settings/onboarding-normalization'
import type { Store } from '../persistence/loading-store/store'
import type { OnboardingState } from '../../shared/onboarding/onboarding-state-types'
import type { ChatUiLaunchTipVariant } from '../../shared/feature-education/chat-ui-launch-tip-audience'
import { isChatUiLaunchTipDeferredForConsent } from '../telemetry/chat-ui-launch-tip-cohort'

export function registerOnboardingHandlers(store: Store, ipc: IpcHandleRegistrar = ipcMain): void {
  if (ipc === ipcMain) {
    ipcMain.removeHandler('onboarding:get')
    ipcMain.removeHandler('onboarding:update')
    ipcMain.removeHandler('onboarding:getChatUiLaunchTipVariant')
  }

  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('onboarding:get', 'main-only', (): OnboardingState => store.getOnboarding())
  // Sanitize untyped IPC keys and values before persisting onboarding state.
  trustedIpc.handle('onboarding:update', 'main-only', (_event, updates: unknown): OnboardingState => {
    return store.updateOnboarding(sanitizeOnboardingUpdate(updates))
  })
  // 'none' skips the tip this launch without marking it seen, so it returns once consent resolves.
  trustedIpc.handle('onboarding:getChatUiLaunchTipVariant', 'main-only', (): ChatUiLaunchTipVariant =>
    isChatUiLaunchTipDeferredForConsent() ? 'none' : store.getChatUiLaunchTipVariant()
  )
}
