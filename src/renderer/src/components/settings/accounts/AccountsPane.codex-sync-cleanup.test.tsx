// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodexConfigSyncStatus } from '../../../../../shared/agent-accounts/codex/codex-config-sync-types'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { AccountsPane } from './AccountsPane'

const mocks = vi.hoisted(() => ({
  watchCallbacks: [] as ((status: CodexConfigSyncStatus | null) => void)[],
  stopSpies: [] as ReturnType<typeof vi.fn>[]
}))

vi.mock('../../../runtime/provider-accounts/codex-config-sync-observer', () => ({
  watchCodexConfigSyncStatus: (onStatus: (status: CodexConfigSyncStatus | null) => void) => {
    mocks.watchCallbacks.push(onStatus)
    const stop = vi.fn()
    mocks.stopSpies.push(stop)
    return stop
  }
}))

vi.mock('./use-accounts-pane-roster', () => ({
  useAccountsPaneRoster: () => ({
    ownerCodexAccounts: { accounts: [], activeAccountId: null, systemDefault: null },
    setCodexAccounts: vi.fn(),
    codexAccountsLoaded: true,
    setCodexAccountsLoaded: vi.fn(),
    ownerClaudeAccounts: { accounts: [], activeAccountId: null },
    setClaudeAccounts: vi.fn(),
    ownerUsage: null,
    reloadRoster: vi.fn()
  })
}))

vi.mock('./use-accounts-pane-order', () => ({
  useAccountsPaneOrder: () => ({
    accountOrder: { codex: [], claude: [] }
  })
}))

vi.mock('./use-observed-account-usage', () => ({
  useObservedAccountUsage: () => ({
    ownerUsage: null,
    claudeAccountUsage: {},
    codexAccountUsage: {}
  })
}))

vi.mock('./usage/use-usage-host-settings', () => ({
  useUsageHostSettings: () => ({
    settings: {},
    loading: false,
    saving: false,
    save: vi.fn()
  })
}))

vi.mock('./accounts-pane-account-actions', () => ({
  createAccountsPaneRunners: () => ({
    runCodexAccountAction: vi.fn(),
    runClaudeAccountAction: vi.fn(),
    renameAccount: vi.fn()
  })
}))

vi.mock('./codex/accounts-pane-codex-section', () => ({
  renderCodexAccountsSection: (model: { codexConfigSyncWarning?: string | null }) => (
    <div key="codex" data-testid="provider-codex">
      {model.codexConfigSyncWarning ? (
        <span data-testid="codex-sync-warning">{model.codexConfigSyncWarning}</span>
      ) : null}
    </div>
  )
}))

vi.mock('./claude/accounts-pane-claude-section', () => ({
  renderClaudeAccountsSection: () => null
}))

vi.mock('./accounts-pane-usage-sections', () => ({
  renderAccountsUsageSections: () => []
}))

vi.mock('./accounts-pane-removal-dialogs', () => ({
  renderAccountsRemovalDialogs: () => null
}))

vi.mock('./account-rename-dialog', () => ({
  AccountRenameDialog: () => null
}))

vi.mock('./PelagoModelFabricAccountsBanner', () => ({
  PelagoModelFabricAccountsBanner: () => null
}))

function makeSettings(
  enabledAgents: string[],
  localAccountRuntime: 'host' | 'wsl' = 'host'
): GlobalSettings {
  return {
    pelagoEnabledExternalAgents: enabledAgents,
    disabledTuiAgents: [],
    localAccountRuntime,
    localAccountWslDistro: 'Ubuntu'
  } as unknown as GlobalSettings
}

const HOST_SCOPE = { target: { kind: 'local' as const } }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.watchCallbacks.length = 0
  mocks.stopSpies.length = 0
})

afterEach(() => {
  cleanup()
})

describe('AccountsPane Codex config sync stale-state cleanup', () => {
  it('clears previous Codex config sync warning when leaving host watch and re-entering before fresh status arrives', () => {
    const baseProps = {
      updateSettings: vi.fn(),
      updateSettingsOrThrow: vi.fn(async () => {}),
      hostScope: HOST_SCOPE as never,
      wslSupportedPlatform: true,
      wslAvailable: true,
      wslDistros: ['Ubuntu']
    }

    const { rerender } = render(
      <AccountsPane {...baseProps} settings={makeSettings(['codex'], 'host')} />
    )
    expect(mocks.watchCallbacks).toHaveLength(1)

    act(() => {
      mocks.watchCallbacks[0]?.({
        state: 'stalled',
        reason: 'unreadable-source',
        systemConfigPath: '/home/dev/.codex/config.toml'
      })
    })
    expect(screen.getByTestId('codex-sync-warning').textContent).toBe('unreadable-source')

    // Switch to WSL runtime (watch turns off and cleanup clears previous warning).
    rerender(<AccountsPane {...baseProps} settings={makeSettings(['codex'], 'wsl')} />)
    expect(screen.queryByTestId('codex-sync-warning')).toBeNull()
    expect(mocks.stopSpies[0]).toHaveBeenCalledTimes(1)

    // Switch back to host runtime before the fresh async status arrives: stale warning must not flash back.
    rerender(<AccountsPane {...baseProps} settings={makeSettings(['codex'], 'host')} />)
    expect(mocks.watchCallbacks).toHaveLength(2)
    expect(screen.queryByTestId('codex-sync-warning')).toBeNull()
  })
})
