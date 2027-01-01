import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import type { Store } from '../../persistence/loading-store/store'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import { isDashboardPopoutRenderer } from '../../window/dashboard-popout-window'
import { isPipMonitorRenderer } from '../../window/pip/pip-ipc-trust'
import { isQuickChatRenderer } from '../../window/quick-chat/quick-chat-ipc-trust'
import { isWorkspaceSpaceWindowRenderer } from '../../window/workspace-space-window'
import { isTrustedUIRenderer } from '../ui'
import { registerLazySettingsImportAndAppIconHandlers } from './lazy-settings-import-and-app-icon-ipc'
import { getDraftProtectionStatus, protectSharedDraft } from './shared-draft-storage'
import type { AgentAwakeService } from '../../power/agent-awake-service'
import { applyAutomaticUpdatesSetting } from '../../updater/updater-service-slot'
import { readSettingsWithRuntimeEnvironmentPreference } from '../runtime-environments/catalog/runtime-environment-preference'
import { getRuntimeEnvironmentRegistryRoot } from '../runtime-environments/catalog/runtime-environment-registry-root'
import { keepMainRecordedPREntries } from '../../github/pull-requests/refresh/main-recorded-pr-entries'
import {
  sharedCodexServersEnabled,
  withEffectiveSharedCodexServersSetting
} from '../../codex/app-server/shared-servers/codex-shared-server-rollout'
import { normalizePelagoEnabledExternalAgents } from '../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import { haveSameDisabledTuiAgents } from '../../../shared/agent-launch/catalog/tui-agent-selection'
import {
  classifyTrustedIpcSender,
  createTrustedIpcRegistrar
} from '../renderer-requests/main-renderer-sender-trust'

function haveSameEnabledExternalAgents(
  before: GlobalSettings['pelagoEnabledExternalAgents'],
  after: GlobalSettings['pelagoEnabledExternalAgents']
): boolean {
  const prev = normalizePelagoEnabledExternalAgents(before).sort()
  const next = normalizePelagoEnabledExternalAgents(after).sort()
  return prev.length === next.length && prev.every((agent, index) => agent === next[index])
}

const registryRoot = getRuntimeEnvironmentRegistryRoot

function isTrustedSettingsBroadcastTarget(wc: WebContents): boolean {
  if (wc.isDestroyed() || isQuickChatRenderer(wc) || isPipMonitorRenderer(wc)) {
    return false
  }
  return (
    isTrustedUIRenderer(wc) ||
    isWorkspaceSpaceWindowRenderer(wc) ||
    isDashboardPopoutRenderer(wc)
  )
}

export function registerSettingsHandlers(
  store: Store,
  agentAwakeService?: AgentAwakeService
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipcMain)
  registerLazySettingsImportAndAppIconHandlers(store)
  trustedIpc.handle('settings:protectSharedDraft', 'main-only', protectSharedDraft)
  trustedIpc.handle(
    'settings:getDraftProtectionStatus',
    'trusted-desktop',
    getDraftProtectionStatus
  )
  trustedIpc.handle(
    'agentAwake:getStatus',
    'trusted-desktop',
    () => agentAwakeService?.getStatus() ?? { mode: 'off', active: false }
  )
  agentAwakeService?.subscribe?.((status) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed() && isTrustedSettingsBroadcastTarget(window.webContents)) {
        window.webContents.send('agentAwake:changed', status)
      }
    }
  })

  store.onSettingsChanged((updates, settings, originWebContentsId) => {
    if ('automaticUpdateMode' in updates || 'automaticUpdates' in updates) {
      applyAutomaticUpdatesSetting()
    }
    const rendererUpdates =
      'experimentalSharedCodexServers' in updates ||
      'experimentalSharedCodexServersUserSet' in updates
        ? { ...updates, experimentalSharedCodexServers: sharedCodexServersEnabled(settings) }
        : updates
    for (const window of BrowserWindow.getAllWindows()) {
      const isOrigin =
        originWebContentsId !== undefined && window.webContents.id === originWebContentsId
      if (
        !window.isDestroyed() &&
        !isOrigin &&
        isTrustedSettingsBroadcastTarget(window.webContents)
      ) {
        window.webContents.send('settings:changed', rendererUpdates)
      }
    }
  })

  const readSettings = async (): Promise<GlobalSettings> =>
    withEffectiveSharedCodexServersSetting(
      await readSettingsWithRuntimeEnvironmentPreference(store, registryRoot())
    )
  trustedIpc.handle('settings:get', 'trusted-desktop', readSettings)

  trustedIpc.handle(
    'settings:update-pr-bot-author-override',
    'main-only',
    async (event, args: { author: string; isBot: boolean }) => {
      const { applyPRBotAuthorOverride } =
        await import('../../../shared/source-control/review-comments/pr-bot-author-overrides')
      const current = store.getSettings().prBotAuthorOverrides
      const next = applyPRBotAuthorOverride(current, args.author, args.isBot)
      store.updateSettings(
        { prBotAuthorOverrides: next },
        { notifyListeners: true, originWebContentsId: event.sender.id }
      )
      return withEffectiveSharedCodexServersSetting(store.getSettings())
    }
  )

  // PTYs can bind before hydration; transport authority selection needs persisted settings synchronously.
  ipcMain.on('settings:get-sync', async (event) => {
    if (!classifyTrustedIpcSender(event, 'all-trusted-ui')) {
      event.returnValue = null
      return
    }
    event.returnValue = await readSettings()
  })

  trustedIpc.handle('settings:set', 'main-and-space', async (event, args: Partial<GlobalSettings>) => {
    const { handleSettingsSet } = await import('./settings-set-handler')
    const { sanitizedArgs, before, result } = await handleSettingsSet(
      store,
      agentAwakeService,
      event,
      args
    )
    if ('appIcon' in sanitizedArgs && before.appIcon !== result.appIcon) {
      const { applyAppIcon } = await import('../../window/desktop-integration/app-icon')
      applyAppIcon(result.appIcon)
    }
    const externalAgentVisibilityChanged =
      ('pelagoEnabledExternalAgents' in sanitizedArgs &&
        !haveSameEnabledExternalAgents(
          before.pelagoEnabledExternalAgents,
          result.pelagoEnabledExternalAgents
        )) ||
      ('disabledTuiAgents' in sanitizedArgs &&
        !haveSameDisabledTuiAgents(before.disabledTuiAgents, result.disabledTuiAgents))
    if ('aiVaultSearch' in sanitizedArgs) {
      const { applySessionSearchSettingsChange } =
        await import('../../ai-vault-search/session-search-enablement')
      applySessionSearchSettingsChange(before, result)
    }
    if (externalAgentVisibilityChanged) {
      const [
        { changedAiVaultSearchSettings },
        { sessionSearchServiceInit },
        { updateSessionSearchInService }
      ] = await Promise.all([
        import('../../../shared/ai-vault/search/ai-vault-search-settings'),
        import('../../ai-vault-search/session-search-service-init'),
        import('../../ai-vault/scan-service/session-scanner-service-spawn')
      ])
      if (!('aiVaultSearch' in sanitizedArgs && changedAiVaultSearchSettings(before, result))) {
        const init = sessionSearchServiceInit()
        if (init) {
          updateSessionSearchInService(init)
        }
      }
    }
    return withEffectiveSharedCodexServersSetting(store.getSettings())
  })

  trustedIpc.handle(
    'settings:set-active-runtime-environment-preference',
    'main-only',
    async (event, args: { environmentId?: unknown }): Promise<GlobalSettings> => {
      const requestedEnvironmentId = args?.environmentId
      if (requestedEnvironmentId !== null && typeof requestedEnvironmentId !== 'string') {
        throw new Error('Invalid default host for new projects')
      }
      const requestedId = requestedEnvironmentId?.trim() || null
      let environmentId: string | null = null
      if (requestedId !== null) {
        const { resolveEnvironment } =
          await import('../../../shared/remote-runtime/host-store/runtime-environment-store')
        environmentId = (await resolveEnvironment(registryRoot(), requestedId)).id
      }
      return withEffectiveSharedCodexServersSetting(
        store.updateSettings(
          { activeRuntimeEnvironmentId: environmentId },
          { notifyListeners: true, originWebContentsId: event.sender.id }
        )
      )
    }
  )

  trustedIpc.handle('settings:listFonts', 'trusted-desktop', async () => {
    const { listSystemFontFamilies } = await import('../../window/desktop-integration/system-fonts')
    return listSystemFontFamilies()
  })

  trustedIpc.handle('cache:getGitHub', 'trusted-desktop', () => {
    return store.getGitHubCache()
  })

  trustedIpc.handle(
    'cache:setGitHub',
    'main-only',
    (_event, args: { cache: PersistedState['githubCache'] }) => {
      store.setGitHubCache(keepMainRecordedPREntries(store, args.cache, store.getGitHubCache()))
    }
  )
}
