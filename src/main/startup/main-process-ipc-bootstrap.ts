import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../ipc/renderer-requests/main-renderer-sender-trust'
import { ORCA_LAYOUT_OWNER_IS_MAIN } from '../../shared/workspace-layout/layout-owner-switch'
import { logStartupMilestone } from './diagnostics/startup-diagnostics'
import { mainProcessState as state } from './main-process-state'
import {
  consumeQuitAndStopAllSessionsRequest,
  quitAfterRendererStoppedAllSessions
} from './main-window/main-window-actions'
import { areHostBotsEnabled } from '../bots/bot-team-policy'
import {
  onStructuredAgentSessionsHeldChanged,
  structuredAgentSessionsHeld
} from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { subscribeAgentSessionUploadRemoval } from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'

export function registerMainProcessIpcHandlers(): void {
  const trustedIpc = createTrustedIpcRegistrar(ipcMain)
  trustedIpc.handle('app:awaitFirstWindowStartupServices', 'main-only', async () => {
    await Promise.all([
      state.firstWindowStartupServicesReady,
      state.managedWslCliStartupBarrierReady
    ])
  })
  // Git needs shell PATH/WSL registration, not daemon/hooks; separate barriers keep worktree hydration off terminal startup.
  trustedIpc.handle('app:awaitGitEnvironmentStartupBarrier', 'main-only', async () => {
    await Promise.all([state.shellPathReady, state.managedWslCliStartupBarrierReady])
  })
  trustedIpc.handle('app:prepareTerminalStartupRestoration', 'main-only', async () => {
    await Promise.all([
      state.firstWindowStartupServicesReady,
      state.managedWslCliStartupBarrierReady
    ])
    await state.core.runtime?.prepareStructuredAgentSessionStartupRestoration()
  })
  // Only hosts holding a saved/new structured chat have local rows for the renderer to mirror.
  trustedIpc.handle('app:holdsStructuredAgentSessions', 'all-trusted-ui', () =>
    structuredAgentSessionsHeld()
  )
  onStructuredAgentSessionsHeldChanged((held) => {
    const window = state.mainWindow
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send('app:structuredAgentSessionsHeldChanged', held)
    }
  })
  // Draft restore checks pastes only once; notify when a later sweep removes them.
  subscribeAgentSessionUploadRemoval((uploadDir) => {
    const window = state.mainWindow
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send('app:agentSessionUploadRemoved', uploadDir)
    }
  })
  trustedIpc.handle(
    'app:recoverLegacyWorkerTerminalsForRendererStartup',
    'main-only',
    async (_event, options: { afterReconnect?: boolean } | undefined) => {
    const { recoverLegacyWorkerTerminalsForRendererStartup } =
      await import('./pty-startup/legacy-worker-renderer-recovery')
    return recoverLegacyWorkerTerminalsForRendererStartup({
      firstWindowStartupServicesReady: state.firstWindowStartupServicesReady,
      managedWslCliStartupBarrierReady: state.managedWslCliStartupBarrierReady,
      localPtyProviderStartupReady: state.localPtyProviderStartupReady,
      reconcile: async () => {
        try {
          await state.core.runtime?.refreshRestoredOrchestrationAuthority()
          return await state.core.runtime?.reconcileLegacyWorkerTerminals({
            materializeRenderer: true
          })
        } finally {
          // Main adopts unshown terminals after worker recovery attempts, even failures; the window no longer does.
          if (ORCA_LAYOUT_OWNER_IS_MAIN) {
            const { placeUnshownLiveTerminalsBestEffort } =
              await import('../runtime/terminal/adoption/unshown-live-terminal-placement')
            await placeUnshownLiveTerminalsBestEffort(state.core.runtime)
          }
        }
      },
      onDeferredRecoveryError: (error) => {
        console.warn('[orchestration] legacy worker provider-ready recovery failed', error)
      }
    }).finally(() => {
      // Only the pass after terminal reconnect leaves every restored worker terminal resolvable.
      if (options?.afterReconnect === true) {
        state.core.runtime?.startupWorkerAuthority.finish()
        void state.core.runtime?.reportWorkerStopsAcrossRestartOnce()
      }
    })
  })
  // Renderer pulls after listener mount so early Settings requests survive.
  trustedIpc.handle('ui:consumePendingOpenSettings', 'main-only', (event) =>
    state.pendingOpenSettings.matches(event.sender.id, { consume: true })
  )
  trustedIpc.handle('ui:consumePendingSkillShare', 'main-only', () =>
    state.deepLinks.consumeSkillShare()
  )
  trustedIpc.handle('ui:consumePendingBotLink', 'main-only', async () => {
    const settings = state.store?.getSettings()
    // Bots off: the link only brings Pelago forward.
    if (!areHostBotsEnabled(settings)) {
      state.deepLinks.discardConnectorLinks()
      state.deepLinks.consumeBotLink()
      return null
    }
    const cloudCompatEnabled = settings?.pelagoCloudCompatEnabled === true
    // Rides the bot link's doorbell; the renderer pulls again for any link pending beside it.
    // Cloud Compatibility off: strip cloud tokens in main while still notifying renderer to show an explanatory toast.
    const connectorLink = state.deepLinks.consumeConnectorLink()
    if (connectorLink) {
      return cloudCompatEnabled
        ? { kind: 'connector-link', ...connectorLink }
        : { kind: 'connector-link', source: connectorLink.source, token: '' }
    }
    const accessRequest = state.deepLinks.consumeAccessRequest()
    if (accessRequest) {
      return cloudCompatEnabled
        ? { kind: 'access-request', ...accessRequest }
        : { kind: 'access-request', token: '' }
    }
    const botShareId = state.deepLinks.consumeBotShare()
    if (botShareId) {
      return cloudCompatEnabled
        ? { kind: 'bot-share', shareId: botShareId }
        : { kind: 'bot-share', shareId: '' }
    }
    const link = state.deepLinks.consumeBotLink()
    if (!link) {
      return null
    }
    if (!state.store) {
      return { kind: 'missing' }
    }
    const { openBotDeepLink } = await import('../bots/bot-deep-link-open')
    return openBotDeepLink(state.store, link, async (sessionId) => {
      if (!state.core.runtime) {
        return []
      }
      const { readSessionWorkers } =
        await import('../runtime/rpc/methods/orchestration/worker/session-workers-method')
      return readSessionWorkers(state.core.runtime, sessionId, { connectorOnly: true })
    })
  })
  trustedIpc.handle('ui:consumePendingQuitAndStopAllSessions', 'main-only', (event) =>
    consumeQuitAndStopAllSessionsRequest(event.sender.id)
  )
  trustedIpc.handle('ui:quitAfterStoppingAllSessions', 'main-only', (event) =>
    quitAfterRendererStoppedAllSessions(event.sender.id)
  )
  trustedIpc.handle('ui:consumePendingPluginInstallLink', 'main-only', () =>
    state.pluginInstallLinks.consume()
  )
  // Pull delivers cold-start Open With and proves the listener is ready for later pushes.
  trustedIpc.handle('ui:consumePendingMarkdownFileOpens', 'main-only', async () => {
    state.osDocumentOpenListenerReady = true
    const filePaths = state.osOpenedDocuments.consume()
    if (filePaths.length === 0) {
      return []
    }
    try {
      const { resolveOsOpenedDocuments } = await import('./open-routing/os-opened-documents')
      return await resolveOsOpenedDocuments(filePaths)
    } catch (error) {
      // Restore undelivered paths so a later renderer mount can retry.
      state.osOpenedDocuments.restore(filePaths)
      throw error
    }
  })
  // Pull delivers cold-start folder opens (e.g. Explorer "Open with Pelago") and marks readiness.
  trustedIpc.handle('ui:consumePendingFolderOpens', 'main-only', async () => {
    const {
      osOpenedFolders,
      resolveOsOpenedFolders,
      setOsFolderOpenListenerReady
    } = await import('./open-routing/os-opened-folders')
    setOsFolderOpenListenerReady(true)
    const folderPaths = osOpenedFolders.consume()
    if (folderPaths.length === 0) {
      return []
    }
    try {
      return await resolveOsOpenedFolders(folderPaths, { skipExecutablePath: process.execPath })
    } catch (error) {
      osOpenedFolders.restore(folderPaths)
      throw error
    }
  })
  trustedIpc.handle(
    'app:startupDiagnostic',
    'all-trusted-ui',
    (_event, event: string, details?: Record<string, unknown>) => {
      if (!state.startupDiagnosticsEnabled || !event.startsWith('renderer-')) {
        return
      }
      logStartupMilestone(event, details && typeof details === 'object' ? details : {})
    }
  )
}
