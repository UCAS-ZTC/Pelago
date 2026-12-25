import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { Store } from '../../persistence/loading-store/store'

const mocks = vi.hoisted(() => ({
  applyAgentStatusHooksEnabled: vi.fn(async () => {}),
  recordManagedHookInstallFailure: vi.fn(),
  reconcileAgentView: vi.fn(async () => {}),
  updateSessionSearchInService: vi.fn(),
  sessionSearchServiceInit: vi.fn(() => ({
    databasePath: '/tmp/search.db',
    settings: { enabled: true, historyDays: null },
    roots: { executionHostId: 'local', pelagoEnabledExternalAgents: ['codex'] }
  })),
  applySessionSearchSettingsChange: vi.fn(),
  handleSettingsSet: vi.fn(),
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
}))

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => Promise<unknown>) => {
      mocks.ipcHandlers.set(channel, fn)
    },
    on: vi.fn()
  }
}))
vi.mock('../../claude/agent-view/agent-view-service', () => ({
  getClaudeAgentViewService: () => ({ reconcile: mocks.reconcileAgentView })
}))
vi.mock('../../agent-hooks/installation/managed-agent-hook-controls', () => ({
  applyAgentStatusHooksEnabled: mocks.applyAgentStatusHooksEnabled
}))
vi.mock('../../agent-hooks/installation/install-telemetry', () => ({
  recordManagedHookInstallFailure: mocks.recordManagedHookInstallFailure
}))
vi.mock('../../ai-vault-search/session-search-enablement', () => ({
  applySessionSearchSettingsChange: mocks.applySessionSearchSettingsChange
}))
vi.mock('../../ai-vault-search/session-search-service-init', () => ({
  sessionSearchServiceInit: mocks.sessionSearchServiceInit
}))
vi.mock('../../ai-vault/scan-service/session-scanner-service-spawn', () => ({
  updateSessionSearchInService: mocks.updateSessionSearchInService
}))
vi.mock('./lazy-settings-import-and-app-icon-ipc', () => ({
  registerLazySettingsImportAndAppIconHandlers: vi.fn()
}))
vi.mock('./settings-set-handler', () => ({
  handleSettingsSet: mocks.handleSettingsSet
}))
vi.mock('../ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => sender.id === 1
}))
vi.mock('../../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))
vi.mock('../../window/workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: () => false
}))
vi.mock('../../window/dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: () => false
}))

import { applySettingsUpdateSideEffects } from './settings-update-side-effects'
import { registerSettingsHandlers } from './settings'

describe('live settings re-sync for pelagoEnabledExternalAgents and disabledTuiAgents', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.ipcHandlers.clear()
  })

  it('reconciles managed agent hooks live when pelagoEnabledExternalAgents changes', async () => {
    const before = {
      agentStatusHooksEnabled: true,
      pelagoEnabledExternalAgents: [],
      disabledTuiAgents: []
    } as unknown as GlobalSettings
    const result = {
      agentStatusHooksEnabled: true,
      pelagoEnabledExternalAgents: ['claude'],
      disabledTuiAgents: []
    } as unknown as GlobalSettings
    const store = { getSettings: () => result } as unknown as Store

    await applySettingsUpdateSideEffects({
      store,
      sanitizedArgs: { pelagoEnabledExternalAgents: ['claude'] },
      before,
      result
    })

    expect(mocks.applyAgentStatusHooksEnabled).toHaveBeenCalledTimes(1)
    expect(mocks.applyAgentStatusHooksEnabled).toHaveBeenCalledWith(
      true,
      result,
      expect.objectContaining({ userInitiated: true })
    )
  })

  it('pushes updated AI Vault search roots live from settings:set when pelagoEnabledExternalAgents or disabledTuiAgents changes', async () => {
    const before = {
      pelagoEnabledExternalAgents: [],
      disabledTuiAgents: [],
      aiVaultSearch: { enabled: true, historyDays: null }
    } as unknown as GlobalSettings
    const result = {
      pelagoEnabledExternalAgents: ['codex'],
      disabledTuiAgents: [],
      aiVaultSearch: { enabled: true, historyDays: null }
    } as unknown as GlobalSettings
    const store = {
      getSettings: () => result,
      onSettingsChanged: () => () => {}
    } as unknown as Store

    mocks.handleSettingsSet.mockResolvedValueOnce({
      sanitizedArgs: { pelagoEnabledExternalAgents: ['codex'] },
      before,
      result
    })

    registerSettingsHandlers(store)
    const setHandler = mocks.ipcHandlers.get('settings:set')!
    vi.stubEnv('ELECTRON_RENDERER_URL', '')
    const url = pathToFileURL(
      process.platform === 'win32'
        ? 'C:\\app\\out\\renderer\\index.html'
        : '/app/out/renderer/index.html'
    ).href
    const mainFrame = { url }
    const trustedEvent = {
      sender: {
        id: 1,
        isDestroyed: () => false,
        getType: () => 'window',
        getURL: () => url,
        mainFrame
      },
      senderFrame: mainFrame
    }
    await setHandler(trustedEvent, { pelagoEnabledExternalAgents: ['codex'] })

    expect(mocks.sessionSearchServiceInit).toHaveBeenCalledTimes(1)
    expect(mocks.updateSessionSearchInService).toHaveBeenCalledWith(
      expect.objectContaining({
        roots: expect.objectContaining({ pelagoEnabledExternalAgents: ['codex'] })
      })
    )
  })
})
