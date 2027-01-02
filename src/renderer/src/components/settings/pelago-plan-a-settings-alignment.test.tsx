// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as CodeWorkspaceSwitch from '@/components/app-rail/pelago-code-workspace-switch'
import { setPelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { useAppStore } from '@/store/index'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { KEYBINDING_DEFINITIONS } from '../../../../shared/keybindings/definitions'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { AccountsPane } from './accounts/AccountsPane'
import { AgentsPane } from './agents/AgentsPane'
import { getAgentCacheTimerSearchEntries } from './agents/behavior/agent-cache-timer-search'
import { getAgentCliUpdateCheckTitle } from './agents/behavior/agent-cli-update-check-copy'
import { getAgentStatusHooksTitle } from './agents/behavior/agent-status-hooks-copy'
import { getAgentWorkspaceTrustTitle } from './agents/behavior/agent-workspace-trust-copy'
import { getClaudeSubagentNavigationTitle } from './agents/behavior/claude-subagent-navigation-copy'
import { getCodexHistorySharingTitle } from './agents/behavior/codex-history-sharing-copy'
import { getCodexTerminalServerIsolationTitle } from './agents/runtime/codex-terminal-server-isolation-copy'
import { ChatNamingSetting } from './chat/ChatNamingSetting'
import { AgentDefaultSurfaceSection } from './agents/surfaces/AgentDefaultSurfaceSection'
import { AGENT_DEFAULT_SURFACE_SECTION_ID } from './agents/agents-search'
import {
  buildPlanAAccountsSearchEntries,
  buildPlanAAgentsSearchEntries
} from './navigation/pelago-plan-a-settings-search'
import { getAdvancedSearchEntry } from './advanced/advanced-search'
import { getMatchingPelagoDomainJumps } from './navigation/pelago-settings-domain-jumps'
import { SettingsSidebar } from './navigation/SettingsSidebar'
import { renderStatsSettingsSection } from './page/settings-interface-secondary-section-renderers'
import type { SettingsRenderContext } from './page/settings-render-context'
import { ActiveSettingsSectionProvider } from './section-layout/SettingsSection'
import { matchesSettingsSearch } from './search/settings-search'
import { filterKeybindingDefinitionsForPelago } from './shortcuts/keybinding-title-copy'
import { getShortcutsPaneSearchEntries } from './shortcuts/shortcuts-search'
import { SessionHistorySettingsPane } from './session-history/SessionHistorySettingsPane'
import { StatsPane } from '../stats/StatsPane'
import { translate } from '@/i18n/i18n'

const mocks = vi.hoisted(() => ({
  fetchFinops: vi.fn(),
  switchTier: vi.fn(),
  openCodeWorkspace: vi.fn<(...args: unknown[]) => Promise<void>>(async () => {}),
  useAccountsPaneRoster: vi.fn(),
  watchCodexConfigSyncStatus: vi.fn(() => () => {})
}))

vi.mock('@/components/settings/bots/ztc-shared/pelago-model-registry-client', () => ({
  fetchPelagoModelFinopsSummary: (...args: unknown[]) => mocks.fetchFinops(...args)
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [{ id: 'bot-chief', name: 'Chief of Staff' }],
  readBots: () => [],
  readBotsEnabled: () => true
}))
vi.mock('@/lib/bot-group-catalog-snapshot', () => ({
  readBotGroups: () => []
}))
vi.mock('@/pelago-shell/pelago-mode-workspace-memory', () => ({
  switchPelagoWorkspaceTier: (...args: unknown[]) => mocks.switchTier(...args)
}))
vi.mock('@/components/app-rail/pelago-code-workspace-switch', async (importOriginal) => {
  const actual = await importOriginal<typeof CodeWorkspaceSwitch>()
  return {
    ...actual,
    openCodeWorkspaceFromRail: (...args: unknown[]) => mocks.openCodeWorkspace(...args)
  }
})
vi.mock('./accounts/use-accounts-pane-roster', () => ({
  useAccountsPaneRoster: (...args: unknown[]) => {
    mocks.useAccountsPaneRoster(...args)
    return {
      ownerCodexAccounts: { accounts: [], activeAccountId: null },
      setCodexAccounts: vi.fn(),
      codexAccountsLoaded: true,
      setCodexAccountsLoaded: vi.fn(),
      ownerClaudeAccounts: { accounts: [], activeAccountId: null },
      setClaudeAccounts: vi.fn(),
      ownerUsage: null,
      reloadRoster: vi.fn()
    }
  }
}))
vi.mock('./accounts/use-observed-account-usage', () => ({
  useObservedAccountUsage: () => ({ claudeAccountUsage: null, codexAccountUsage: null })
}))
vi.mock('./accounts/usage/use-usage-host-settings', () => ({
  useUsageHostSettings: () => ({})
}))
vi.mock('./accounts/accounts-pane-order', () => ({
  useAccountsPaneOrder: () => ({})
}))
vi.mock('../../runtime/provider-accounts/codex-config-sync-observer', () => ({
  watchCodexConfigSyncStatus: () => mocks.watchCodexConfigSyncStatus()
}))
vi.mock('./accounts/claude/accounts-pane-claude-section', () => ({
  renderClaudeAccountsSection: () => (
    <div key="claude-accounts" data-testid="claude-accounts-section">
      Claude Accounts
    </div>
  )
}))
vi.mock('./accounts/codex/accounts-pane-codex-section', () => ({
  renderCodexAccountsSection: () => (
    <div key="codex-accounts" data-testid="codex-accounts-section">
      Codex Accounts
    </div>
  )
}))
vi.mock('./accounts/providers/AntigravityAccountsSection', () => ({
  AntigravityAccountsSection: () => <div data-testid="antigravity-accounts-section" />
}))
vi.mock('./accounts/providers/GrokAccountsSection', () => ({
  GrokAccountsSection: () => <div data-testid="grok-accounts-section" />
}))
vi.mock('./accounts/providers/ManagedDataAccountsSection', () => ({
  ManagedDataAccountsSection: ({ provider }: { provider: string }) => (
    <div data-testid={`managed-data-${provider}`} />
  )
}))
vi.mock('./accounts/providers/accounts-pane-opencode-section', () => ({
  renderOpenCodeAccountsSection: () => <div data-testid="opencode-accounts-section" />
}))
vi.mock('./accounts/providers/CursorAccountsSection', () => ({
  CursorAccountsSection: () => <div data-testid="cursor-accounts-section" />
}))
vi.mock('./accounts/providers/CopilotAccountsSection', () => ({
  CopilotAccountsSection: () => <div data-testid="copilot-accounts-section" />
}))
vi.mock('./accounts/usage/ZcodePlanAccountsSection', () => ({
  ZcodePlanAccountsSection: () => <div data-testid="zcode-accounts-section" />
}))
vi.mock('./accounts/usage/DeepSeekAccountsSection', () => ({
  DeepSeekAccountsSection: () => <div data-testid="deepseek-accounts-section" />
}))
vi.mock('./agents/launch/AgentLaunchSettingsSection', () => ({
  AgentLaunchSettingsSection: () => <div data-testid="agent-launch-section" />
}))
vi.mock('./agents/behavior/CodexHistorySharingSetting', () => ({
  CodexHistorySharingSetting: () => <div data-testid="codex-history-sharing" />
}))
vi.mock('./agents/behavior/AgentWorkspaceTrustSetting', () => ({
  AgentWorkspaceTrustSetting: () => <div data-testid="agent-workspace-trust" />
}))
vi.mock('./agents/runtime/CodexTerminalServerIsolationSetting', () => ({
  CodexTerminalServerIsolationSetting: () => <div data-testid="codex-terminal-isolation" />
}))
vi.mock('./agents/behavior/AgentCacheTimerSection', () => ({
  AgentCacheTimerSection: () => <div data-testid="agent-cache-timer" />
}))
vi.mock('./agents/runtime/AgentRuntimeSetting', () => ({
  AgentRuntimeSetting: () => <div data-testid="agent-runtime-setting" />
}))
vi.mock('./agents/behavior/AgentAwakeSetting', () => ({
  AgentAwakeSetting: () => <div data-testid="agent-awake-setting" />
}))
vi.mock('../session-search/use-session-search-status', () => ({
  useSessionSearchStatus: () => ({ status: null, failed: false })
}))
vi.mock('./runtime-environments/catalog/use-runtime-environment-catalog', () => ({
  useRuntimeEnvironmentCatalog: () => ({ environments: [], detailsByEnvironmentId: {} })
}))
vi.mock('./session-history/SessionSearchAdvancedSection', () => ({
  SessionSearchAdvancedSection: () => null
}))

const sampleFinops: PelagoModelFinopsSummary = {
  windowDays: 7,
  generatedAt: Date.now(),
  totalCalls: 42,
  totalInputTokens: 120_000,
  totalOutputTokens: 30_000,
  totalCacheReadTokens: 15_000,
  measuredCostUsd: 1.25,
  estimatedCostUsd: 0.15,
  totalQuotaUnits: 0,
  frontierBaselineUsd: 3.5,
  estimatedSavingsUsd: 2.1,
  estimatedSavingsPercent: 60,
  frontierBaselineQuotaUnits: 0,
  savedQuotaUnits: 0,
  failoverCalls: 0,
  byTier: [
    {
      tier: 'economy',
      calls: 30,
      inputTokens: 90_000,
      outputTokens: 20_000,
      cacheReadTokens: 10_000,
      measuredCostUsd: 0.45,
      estimatedCostUsd: 0,
      quotaUnits: 0
    }
  ],
  byAgent: [
    {
      agent: 'pelago-direct',
      calls: 42,
      inputTokens: 120_000,
      outputTokens: 30_000,
      measuredCostUsd: 1.25,
      estimatedCostUsd: 0.15,
      quotaUnits: 0
    }
  ],
  byBot: [
    {
      botId: 'bot-chief',
      calls: 42,
      measuredCostUsd: 1.25,
      estimatedCostUsd: 0.15,
      quotaUnits: 0,
      failoverCalls: 0
    }
  ],
  budgetAlerts: []
}

function makeSettings(overrides: Partial<GlobalSettings> = {}): GlobalSettings {
  return {
    ...getDefaultSettings('/tmp/pelago-test'),
    pelagoEnabledExternalAgents: [],
    ...overrides
  }
}

beforeEach(() => {
  mocks.fetchFinops.mockReset()
  mocks.switchTier.mockReset()
  mocks.openCodeWorkspace.mockReset()
  mocks.openCodeWorkspace.mockResolvedValue(undefined)
  mocks.useAccountsPaneRoster.mockReset()
  mocks.watchCodexConfigSyncStatus.mockReset()
  mocks.watchCodexConfigSyncStatus.mockReturnValue(() => {})
  mocks.fetchFinops.mockResolvedValue(sampleFinops)
  setPelagoWorkspaceTier('simple')
  useAppStore.setState({
    settings: makeSettings(),
    settingsSearchQuery: '',
    worktreesByRepo: {},
    folderWorkspaces: [],
    statsSummary: {
      totalAgentsSpawned: 0,
      totalAgentTimeMs: 0,
      totalPRsCreated: 0,
      firstEventAt: null
    },
    fetchStatsSummary: vi.fn(async () => {})
  })
})

afterEach(() => {
  cleanup()
})

describe('[P0-8] Plan A Settings Alignment across Accounts, Stats, Agents, Chat, and Session History', () => {
  it('AccountsPane shows Model Fabric banner, hides all unenabled external sections (and never MiniMax), and shows opted-in providers', () => {
    const settingsOff = makeSettings({ pelagoEnabledExternalAgents: [] })
    const { rerender } = render(
      <AccountsPane
        settings={settingsOff}
        updateSettings={vi.fn()}
        updateSettingsOrThrow={vi.fn(async () => {})}
        hostScope={{ target: { kind: 'local' }, available: true }}
      />
    )

    expect(screen.getByText(/Pelago Model Routing Center & API Keys/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Open Model Routing/i })).toBeTruthy()
    expect(screen.getByText(/External coding tool accounts are hidden/i)).toBeTruthy()
    expect(screen.queryByTestId('claude-accounts-section')).toBeNull()
    expect(screen.queryByTestId('codex-accounts-section')).toBeNull()
    expect(screen.queryByTestId('cursor-accounts-section')).toBeNull()
    expect(screen.queryByText(/MiniMax/i)).toBeTruthy() // mentioned in Model Fabric description only
    // [Bug #23] No external account roster or ~/.codex sync watchers run under Plan A default.
    expect(mocks.useAccountsPaneRoster).toHaveBeenLastCalledWith(null, false)
    expect(mocks.watchCodexConfigSyncStatus).not.toHaveBeenCalled()

    const settingsClaude = makeSettings({ pelagoEnabledExternalAgents: ['claude'] })
    rerender(
      <AccountsPane
        settings={settingsClaude}
        updateSettings={vi.fn()}
        updateSettingsOrThrow={vi.fn(async () => {})}
        hostScope={{ target: { kind: 'local' }, available: true }}
      />
    )
    expect(screen.getByTestId('claude-accounts-section')).toBeTruthy()
    expect(screen.queryByTestId('codex-accounts-section')).toBeNull()
    expect(screen.queryByTestId('cursor-accounts-section')).toBeNull()
    expect(mocks.useAccountsPaneRoster).toHaveBeenLastCalledWith(null, true)
    expect(mocks.watchCodexConfigSyncStatus).not.toHaveBeenCalled()
  })

  it('[Bug #11] omits hidden Plan A Agents and Accounts search entries when pelagoEnabledExternalAgents is empty', () => {
    const planAAgents = buildPlanAAgentsSearchEntries({
      isWebClient: false,
      isLocalWindowsHost: true,
      enabledExternalAgents: []
    })
    const planAAgentTitles = new Set(planAAgents.map((entry) => entry.title))
    // All 7 external-CLI-only behavior controls hidden in AgentsPane must be absent from Settings search.
    expect(planAAgentTitles.has(getCodexHistorySharingTitle())).toBe(false)
    expect(planAAgentTitles.has(getCodexTerminalServerIsolationTitle())).toBe(false)
    expect(planAAgentTitles.has(getAgentStatusHooksTitle())).toBe(false)
    expect(planAAgentTitles.has(getAgentCliUpdateCheckTitle())).toBe(false)
    expect(planAAgentTitles.has(getClaudeSubagentNavigationTitle())).toBe(false)
    expect(planAAgentTitles.has(getAgentWorkspaceTrustTitle())).toBe(false)
    for (const cacheEntry of getAgentCacheTimerSearchEntries()) {
      expect(planAAgentTitles.has(cacheEntry.title)).toBe(false)
    }

    // Opting in to an external agent restores those search entries.
    const optedInAgents = buildPlanAAgentsSearchEntries({
      isWebClient: false,
      isLocalWindowsHost: true,
      enabledExternalAgents: ['claude']
    })
    const optedInTitles = new Set(optedInAgents.map((entry) => entry.title))
    expect(optedInTitles.has(getCodexHistorySharingTitle())).toBe(true)
    expect(optedInTitles.has(getClaudeSubagentNavigationTitle())).toBe(true)

    const planAAccounts = buildPlanAAccountsSearchEntries([])
    expect(planAAccounts.map((entry) => entry.title)).toEqual([
      'Pelago Model Routing Center & API Keys'
    ])

    // R1-39 / R2-22: zero-CLI settings search hides disabled external CLIs & default surface section,
    // exposes single opt-in external engines entry, and routes IM/A2A/Vault/SOP via first-class domain jumps.
    expect(planAAgents.some((entry) => 'targetSectionId' in entry && entry.targetSectionId === AGENT_DEFAULT_SURFACE_SECTION_ID)).toBe(false)
    expect(planAAgentTitles.has('External Coding Tools')).toBe(true)
    expect(planAAgentTitles.has('MiMo Code')).toBe(false)
    expect(planAAgentTitles.has('Prime Agent')).toBe(false)
    expect(planAAgentTitles.has('Kimi')).toBe(false)

    const shortcutEntriesZeroCli = getShortcutsPaneSearchEntries({ enabledExternalAgents: [] })
    const combinedZeroCli = [...planAAgents, ...planAAccounts, ...shortcutEntriesZeroCli]
    const imSettingMatches = combinedZeroCli.filter((entry) => matchesSettingsSearch('IM', entry))
    expect(imSettingMatches.some((entry) => /mimo|prime|kimi/i.test(entry.title))).toBe(false)

    const imDomainJumps = getMatchingPelagoDomainJumps('IM', false, translate, false)
    expect(imDomainJumps.some((entry) => entry.id === 'jump-hub-im-bridge')).toBe(true)

    expect(optedInAgents.some((entry) => 'agentId' in entry && entry.agentId === 'claude')).toBe(true)

    const claudeAccounts = buildPlanAAccountsSearchEntries(['claude'])
    expect(claudeAccounts.some((entry) => /claude/i.test(entry.title))).toBe(true)
    expect(claudeAccounts.some((entry) => /minimax/i.test(entry.title))).toBe(false)
    expect(claudeAccounts.some((entry) => /codex/i.test(entry.title))).toBe(false)
  })

  it('[R2-22] real setSettingsSearchQuery("IM") in SettingsSidebar jumps directly to IM Bridge, filters disabled external CLI shortcuts, and updates zero-CLI Stats subtitle', () => {
    const closeSettingsPage = vi.fn()
    const openZtcDashboardPage = vi.fn()
    useAppStore.setState({
      activeView: 'settings',
      settings: makeSettings({ pelagoEnabledExternalAgents: [] }),
      closeSettingsPage,
      openZtcDashboardPage
    })

    // Drive real search state via setSettingsSearchQuery (never bypassing via settingsSearchQuery).
    useAppStore.getState().setSettingsSearchQuery('IM')
    expect(useAppStore.getState().settingsSearchInputQuery).toBe('IM')

    render(
      <SettingsSidebar
        activeSectionId="general"
        settings={makeSettings({ pelagoEnabledExternalAgents: [] })}
        generalGroups={[]}
        repoSections={[]}
        searchCandidates={[]}
        onBack={vi.fn()}
        onSelectSection={vi.fn()}
        onOpenSearchResult={vi.fn()}
      />
    )

    const imJumpButton = screen.getByRole('option', { name: /Chat apps/i })
    fireEvent.click(imJumpButton)
    expect(closeSettingsPage).toHaveBeenCalledTimes(1)
    expect(openZtcDashboardPage).toHaveBeenCalledWith('shared', { sharedTab: 'chat-apps' })

    // The vault and SOP jump too; other teams (A2A) are a part of Settings itself.
    closeSettingsPage.mockClear()
    openZtcDashboardPage.mockClear()
    expect(getMatchingPelagoDomainJumps('A2A', false, translate, false)).toEqual([])
    expect(getAdvancedSearchEntry().otherTeams.keywords).toContain('a2a')

    getMatchingPelagoDomainJumps('Vault', false, translate, false)[0]?.run()
    expect(openZtcDashboardPage).toHaveBeenLastCalledWith('shared', { sharedTab: 'tools' })

    getMatchingPelagoDomainJumps('SOP', false, translate, false)[0]?.run()
    expect(openZtcDashboardPage).toHaveBeenLastCalledWith('pipelines')

    // Shortcuts search filters disabled external CLI tab.newAgent.* shortcuts when zero-CLI.
    const defaultShortcutTitles = getShortcutsPaneSearchEntries().map((e) => e.title)
    expect(defaultShortcutTitles.some((title) => /mimo|prime agent|kimi|claude|codex/i.test(title))).toBe(false)
    const claudeShortcutTitles = getShortcutsPaneSearchEntries({
      enabledExternalAgents: ['claude']
    }).map((e) => e.title)
    expect(claudeShortcutTitles.some((title) => /claude/i.test(title))).toBe(true)
    expect(claudeShortcutTitles.some((title) => /mimo|prime agent|kimi/i.test(title))).toBe(false)

    // Clearing search resets both settingsSearchInputQuery and settingsSearchQuery.
    useAppStore.getState().setSettingsSearchQuery('')
    expect(useAppStore.getState().settingsSearchInputQuery).toBe('')
    expect(useAppStore.getState().settingsSearchQuery).toBe('')

    // Zero-CLI Stats subtitle never lists Claude/Codex/OpenCode/Muse/Grok.
    cleanup()
    const makeCtx = (enabledExternalAgents: ('claude' | 'codex')[]): SettingsRenderContext =>
      ({
        model: {
          settings: makeSettings({ pelagoEnabledExternalAgents: enabledExternalAgents }),
          settingsHostScope: { target: { kind: 'local' }, available: true },
          runtimeEnvironments: []
        },
        navigation: {
          getSectionSearchEntries: () => []
        },
        view: {
          isSectionMounted: () => false
        }
      }) as unknown as SettingsRenderContext

    const { rerender } = render(
      <ActiveSettingsSectionProvider value="stats">
        {renderStatsSettingsSection(makeCtx([]))}
      </ActiveSettingsSectionProvider>
    )
    expect(
      screen.getByText(/Pelago Direct usage, Model Routing Center tier spend/i)
    ).toBeTruthy()
    expect(screen.queryByText(/Claude, Codex, OpenCode, Muse/i)).toBeNull()

    rerender(
      <ActiveSettingsSectionProvider value="stats">
        {renderStatsSettingsSection(makeCtx(['claude']))}
      </ActiveSettingsSectionProvider>
    )
    expect(screen.getByText(/Claude, Codex, OpenCode, Muse/i)).toBeTruthy()
  })

  it('[R1-39] AgentDefaultSurfaceSection shows calm zero-CLI active copy (never "Chat UI is off") and filters agent-tab shortcuts', () => {
    const { rerender } = render(
      <AgentDefaultSurfaceSection
        settings={makeSettings({ pelagoEnabledExternalAgents: [] })}
        presentation="switch"
      />
    )
    expect(screen.getByText(/Built-in Chat UI is active/i)).toBeTruthy()
    expect(screen.queryByText(/Chat UI is off/i)).toBeNull()

    rerender(
      <AgentDefaultSurfaceSection
        settings={makeSettings({ pelagoEnabledExternalAgents: [] })}
        presentation="tiles"
      />
    )
    const detailsEl = document.querySelector('details')
    expect(detailsEl).not.toBeNull()
    expect(detailsEl?.open).toBe(false)

    const sampleDefs = KEYBINDING_DEFINITIONS.filter(
      (def) =>
        def.id === 'app.settings' ||
        def.id === 'tab.newAgent.claude' ||
        def.id === 'tab.newAgent.codex'
    )
    const filteredZeroCli = filterKeybindingDefinitionsForPelago(sampleDefs, [])
    expect(filteredZeroCli.map((d) => d.id)).toEqual(['app.settings'])

    const filteredClaude = filterKeybindingDefinitionsForPelago(sampleDefs, ['claude'])
    expect(filteredClaude.map((d) => d.id)).toEqual(['app.settings', 'tab.newAgent.claude'])
  })

  it('StatsPane renders real Pelago Direct & Model Fabric FinOps by default and hides empty external-CLI boilerplate', async () => {
    render(<StatsPane />)

    await waitFor(() => {
      expect(screen.getByText('42')).toBeTruthy()
    })
    expect(mocks.fetchFinops).toHaveBeenCalledWith(
      { period: 'week', scope: 'company', includeRecentRoutes: true },
      { kind: 'local' }
    )
    // Total tokens includes input (120k) + output (30k) + cacheRead (15k) = 165.0k (P2-44).
    expect(screen.getByText('165.0k')).toBeTruthy()
    // P2-2 transparent ledger separates measured API spend ($1.25) from estimated spend (~$0.15) without blending.
    expect(screen.getAllByText('$1.25').length).toBeGreaterThan(0)
    expect(screen.getAllByText(/~\$0\.15/).length).toBeGreaterThan(0)
    expect(screen.getByText('60% ($2.10)')).toBeTruthy()
    expect(screen.getByText('Chief of Staff')).toBeTruthy()
    expect(screen.queryByText(/Start your first agent to begin tracking/i)).toBeNull()
    expect(screen.queryByTestId('usage-provider-select')).toBeNull()

    // Switch window to 30d triggers real FinOps reload.
    fireEvent.click(screen.getByRole('button', { name: 'Last 30 days' }))
    await waitFor(() => {
      expect(mocks.fetchFinops).toHaveBeenCalledWith(
        { period: 30, scope: 'company', includeRecentRoutes: true },
        { kind: 'local' }
      )
    })
  })

  it('AgentsPane hides all 7 external-CLI-only controls when pelagoEnabledExternalAgents is empty', () => {
    const { rerender } = render(
      <AgentsPane
        settings={makeSettings({ pelagoEnabledExternalAgents: [] })}
        updateSettings={vi.fn()}
        hostScope={{ target: { kind: 'local' }, available: true }}
      />
    )
    expect(screen.queryByTestId('codex-history-sharing')).toBeNull()
    expect(screen.queryByTestId('agent-workspace-trust')).toBeNull()
    expect(screen.queryByTestId('codex-terminal-isolation')).toBeNull()
    expect(screen.queryByTestId('agent-cache-timer')).toBeNull()
    expect(screen.queryByLabelText(/subagent/i)).toBeNull()

    rerender(
      <AgentsPane
        settings={makeSettings({ pelagoEnabledExternalAgents: ['claude'] })}
        updateSettings={vi.fn()}
        hostScope={{ target: { kind: 'local' }, available: true }}
      />
    )
    expect(screen.getByTestId('codex-history-sharing')).toBeTruthy()
    expect(screen.getByTestId('agent-workspace-trust')).toBeTruthy()
    expect(screen.getByTestId('codex-terminal-isolation')).toBeTruthy()
    expect(screen.getByTestId('agent-cache-timer')).toBeTruthy()
  })

  it('ChatNamingSetting hides Generate chat titles with Antigravity unless antigravity is enabled', () => {
    const { rerender } = render(
      <ChatNamingSetting
        settings={makeSettings({ pelagoEnabledExternalAgents: [] })}
        updateSettings={vi.fn()}
        writeSourceControlAiSettings={vi.fn(async () => {})}
        forceVisible
      />
    )
    expect(screen.queryByText(/Generate chat titles with Antigravity/i)).toBeNull()

    rerender(
      <ChatNamingSetting
        settings={makeSettings({ pelagoEnabledExternalAgents: ['antigravity'] })}
        updateSettings={vi.fn()}
        writeSourceControlAiSettings={vi.fn(async () => {})}
        forceVisible
      />
    )
    expect(screen.getByText(/Generate chat titles with Antigravity/i)).toBeTruthy()
  })

  it('SessionHistorySettingsPane shows accurate Pelago Direct + CLI notice and opens Vault sidebar without forcing Engineering Mode', async () => {
    const { rerender } = render(
      <TooltipProvider>
        <SessionHistorySettingsPane
          settings={makeSettings({ pelagoEnabledExternalAgents: [] })}
          updateSettings={vi.fn(async () => {})}
        />
      </TooltipProvider>
    )

    expect(
      screen.getByText(/Session History indexes Pelago Direct & external CLI sessions/i)
    ).toBeTruthy()
    // Pure Company mode with Pelago Direct bots (0 code worktrees) still enables Open.
    const companyOpenBtn = screen.getByRole('button', { name: /^Open$/i }) as HTMLButtonElement
    expect(companyOpenBtn.disabled).toBe(false)

    useAppStore.setState({
      worktreesByRepo: {
        'repo-1': [
          {
            id: 'wt-1',
            repoId: 'repo-1',
            path: '/tmp/repo-1',
            branch: 'main',
            isArchived: false
          } as never
        ]
      }
    })
    rerender(
      <TooltipProvider>
        <SessionHistorySettingsPane
          settings={makeSettings({ pelagoEnabledExternalAgents: [] })}
          updateSettings={vi.fn(async () => {})}
        />
      </TooltipProvider>
    )

    const enabledOpenBtn = screen.getByRole('button', { name: /^Open$/i }) as HTMLButtonElement
    expect(enabledOpenBtn.disabled).toBe(false)
    fireEvent.click(enabledOpenBtn)
    expect(mocks.switchTier).not.toHaveBeenCalled()
    await waitFor(() => {
      expect(useAppStore.getState().rightSidebarTab).toBe('vault')
      expect(useAppStore.getState().rightSidebarOpen).toBe(true)
    })
  })
})
