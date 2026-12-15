// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SELF_LOCAL_AUTHORITY } from '../../../../../shared/execution-host/host-authority'
import { useAppStore } from '@/store/index'
import {
  setPelagoIdeDedicatedEditorWorktree
} from '@/pelago-shell/pelago-ide-layout-store'
import { PelagoQuotaBarConfigurator } from '@/pelago-shell/PelagoQuotaBarConfigurator'
import { getPelagoQuotaStyleQuickActions } from '@/components/cmd-j/pelago-quota-quick-actions'
import { AppRail } from '@/components/app-rail/AppRail'
import { PelagoDomainSubBar } from '@/components/app-rail/PelagoDomainSubBar'
import {
  createAppCommandHandlers,
  type AppShortcutState
} from '@/lib/app-commands/app-command-handlers'
import { CombinedDiffToolbar } from '@/components/editor/combined-diff/review-controls/combined-diff-toolbar'
import { getStatusBarEntries, getAppearancePaneSearchEntries } from '../appearance/appearance-search'
import { getPelagoQuotaBarSearchEntries } from '../appearance/pelago-appearance-search'
import { getShortcutsPaneSearchEntries } from '../shortcuts/shortcuts-search'
import { getChatNamingSearchEntry } from '../chat/chat-naming-search'
import { ExperimentalPane } from '../advanced/ExperimentalPane'
import { getExperimentalPaneSearchEntries } from '../advanced/experimental-search'
import {
  AccountDeletionPreviewErrorNotice,
  AccountDeletionSubmitFailureNotice
} from '../advanced/account-deletion/DeleteAccountErrorNotices'
import { AccountDeletionBlockersBox } from '../advanced/account-deletion/DeleteAccountDialogContent'
import { buildCapabilitySettingsSections } from './settings-navigation-capability-sections'
import { buildWorkflowSettingsSections } from './settings-navigation-workflow-sections'
import {
  renderArtifactsSettingsSection,
  renderOrcaAccountSettingsSection,
  renderShareSkillsSettingsSection,
  renderSharedLinksSettingsSection
} from '../page/settings-setup-workflow-section-renderers'
import type { SettingsRenderContext } from '../page/settings-render-context'

vi.mock('@/components/app-rail/AppRailAccountMenu', () => ({
  AppRailAccountMenu: () => null
}))
vi.mock('@/components/app-rail/PelagoDevicesRailMenu', () => ({
  PelagoDevicesRailMenu: () => null
}))
vi.mock('@/components/sidebar/chrome/help-menu-controller', () => ({
  useHelpMenuController: () => ({ dialog: null })
}))
vi.mock('@/components/setup-guide/setup-guide-progress-snapshot', () => ({
  useSetupGuideProgressSnapshot: () => null
}))
vi.mock('../virtual-machines/recipes/EphemeralVmsExperimentalSetting', () => ({
  EphemeralVmsExperimentalSetting: () => null
}))
vi.mock('../wsl/hosts/WslHostsExperimentalSetting', () => ({
  WslHostsExperimentalSetting: () => null
}))

const initialStoreState = useAppStore.getState()

function makeSettings(overrides: Partial<GlobalSettings> = {}): GlobalSettings {
  return {
    ...getDefaultSettings('/tmp/pelago-w2a-test'),
    pelagoCloudCompatEnabled: false,
    pelagoEnabledExternalAgents: [],
    ...overrides
  }
}

function makeRenderContext(settings: GlobalSettings): SettingsRenderContext {
  return {
    model: {
      settings,
      showDesktopOnlySettings: true,
      settingsHostScope: { target: { kind: 'local' }, available: true },
      runtimeEnvironments: [],
      updateSettings: vi.fn(),
      updateSettingsOrThrow: vi.fn()
    },
    navigation: {
      navSections: [{ id: 'shared-links' }],
      getSectionSearchEntries: () => []
    },
    view: {
      isSectionMounted: () => false
    }
  } as unknown as SettingsRenderContext
}

beforeEach(() => {
  useAppStore.setState(initialStoreState, true)
  useAppStore.setState({
    settings: makeSettings(),
    settingsSearchQuery: '',
    activeView: 'ztc-dashboard',
    ztcDashboardSection: 'events'
  })
  setPelagoIdeDedicatedEditorWorktree(null, false)
})

afterEach(() => {
  cleanup()
  setPelagoIdeDedicatedEditorWorktree(null, false)
  useAppStore.setState(initialStoreState, true)
})

describe('W2-A [一.21] Ghost settings search filtering', () => {
  it('filters status bar provider toggles and usage controls by pelagoEnabledExternalAgents and excludes minimax', () => {
    const emptyTitles = getStatusBarEntries({ enabledExternalAgents: [] }).map((e) => e.title)
    expect(emptyTitles).not.toContain('Claude usage')
    expect(emptyTitles).not.toContain('Codex usage')
    expect(emptyTitles).not.toContain('MiniMax usage')
    expect(emptyTitles.some((title) => /usage percentage|usage format/i.test(title))).toBe(false)
    expect(emptyTitles).toContain('Remote hosts')
    expect(emptyTitles).toContain('Ports')

    const claudeTitles = getStatusBarEntries({ enabledExternalAgents: ['claude'] }).map(
      (e) => e.title
    )
    expect(claudeTitles).toContain('Claude usage')
    expect(claudeTitles).not.toContain('Codex usage')
    expect(claudeTitles).not.toContain('MiniMax usage')
    expect(claudeTitles.some((title) => /usage percentage/i.test(title))).toBe(true)

    const appearanceTitles = getAppearancePaneSearchEntries({
      pelagoEnabledExternalAgents: []
    }).map((e) => e.title)
    expect(appearanceTitles).not.toContain('Claude usage')
    expect(appearanceTitles).not.toContain('MiniMax usage')
  })

  it('filters view.plugins and dashboard.toggle from shortcut search when hidden', () => {
    const standaloneTitles = getShortcutsPaneSearchEntries().map((e) => e.title)
    expect(standaloneTitles.some((title) => /plugins/i.test(title))).toBe(false)
    expect(standaloneTitles.some((title) => /agent dashboard/i.test(title))).toBe(false)

    const enabledTitles = getShortcutsPaneSearchEntries({
      includePlugins: true,
      includeAgentDashboard: true
    }).map((e) => e.title)
    expect(enabledTitles.some((title) => /plugins/i.test(title))).toBe(true)
    expect(enabledTitles.some((title) => /agent dashboard/i.test(title))).toBe(true)
  })

  it('omits Antigravity chat-title keyword unless antigravity is enabled', () => {
    const standaloneKeywords = (getChatNamingSearchEntry().keywords ?? []).join(' ')
    expect(standaloneKeywords.toLowerCase()).not.toContain('antigravity')

    const enabledKeywords = (
      getChatNamingSearchEntry({ enabledExternalAgents: ['antigravity'] }).keywords ?? []
    ).join(' ')
    expect(enabledKeywords.toLowerCase()).toContain('antigravity')
  })
})

describe('W2-A [一.21] view.plugins shortcut never swallows keys in standalone mode', () => {
  it('returns false without calling preventDefault when pelagoCloudCompatEnabled is false', () => {
    const preventDefault = vi.fn()
    const state = {
      activeView: 'terminal',
      activeWorktreeId: null,
      actions: { toggleSidebar: vi.fn() },
      creationLayoutActive: false,
      floatingWorkspaceShortcutsActive: false,
      floatingTerminalOpen: false,
      floatingVisibleTabCount: 0,
      keybindings: useAppStore.getState().keybindings,
      openFloatingWorkspaceMaximized: vi.fn(),
      pluginCommands: [],
      setFloatingTerminalOpen: vi.fn(),
      terminalShortcutPolicy: 'orca-first',
      workspaceChromeActive: true
    } as unknown as AppShortcutState

    const standaloneHandlers = createAppCommandHandlers(
      state,
      { target: null, defaultPrevented: false, preventDefault },
      'terminal',
      true
    )
    expect(standaloneHandlers.get('view.plugins')?.()).toBe(false)
    expect(preventDefault).not.toHaveBeenCalled()

    useAppStore.setState({ settings: makeSettings({ pelagoCloudCompatEnabled: true }) })
    const cloudHandlers = createAppCommandHandlers(
      state,
      { target: null, defaultPrevented: false, preventDefault },
      'terminal',
      true
    )
    expect(cloudHandlers.get('view.plugins')?.()).toBe(true)
    expect(preventDefault).toHaveBeenCalledTimes(1)
  })
})

describe('W2-A [二.9] Render-time cloud quarantine, descriptions, quota copy, experimental pane & brand cleanup', () => {
  it('guards all 4 cloud settings section renderers at render time', () => {
    const offCtx = makeRenderContext(makeSettings({ pelagoCloudCompatEnabled: false }))
    expect(renderOrcaAccountSettingsSection(offCtx)).toBeNull()
    expect(renderArtifactsSettingsSection(offCtx)).toBeNull()
    expect(renderShareSkillsSettingsSection(offCtx)).toBeNull()
    expect(renderSharedLinksSettingsSection(offCtx)).toBeNull()

    const onCtx = makeRenderContext(makeSettings({ pelagoCloudCompatEnabled: true }))
    expect(renderOrcaAccountSettingsSection(onCtx)).not.toBeNull()
    expect(renderArtifactsSettingsSection(onCtx)).not.toBeNull()
    expect(renderShareSkillsSettingsSection(onCtx)).not.toBeNull()
    expect(renderSharedLinksSettingsSection(onCtx)).not.toBeNull()
  })

  it('fixes Automations and Accounts descriptions and omits 12-provider / sidebar Quotas pill false promises', () => {
    const navOptions = {
      isMac: false,
      isWindows: true,
      isLocalWindowsHost: true,
      isWindowsTerminalHost: true,
      isWebClient: false,
      botsEnabled: true,
      hostQueuesMessages: false,
      managedBrowserCreationEnabled: true,
      mobileEmulatorCreationEnabled: true,
      showWorkspaceCardLayout: true,
      worktreeCardStyleInSettings: false,
      floatingWorkspaceInSettings: false,
      floatingWorkspaceShortcutsActive: false,
      isDev: false,
      optInOnlyExperiments: { agentDashboard: false, terminalAttention: false },
      isLinearConnected: false,
      repos: [],
      bots: []
    }
    const automations = buildWorkflowSettingsSections(navOptions, []).find(
      (s) => s.id === 'automations'
    )
    expect(automations?.description.toLowerCase()).not.toContain('sidebar')

    const accounts = buildCapabilitySettingsSections(navOptions).find((s) => s.id === 'accounts')
    expect(accounts?.description).not.toContain('MiniMax')

    const { rerender } = render(<PelagoQuotaBarConfigurator />)
    expect(document.body.textContent).not.toContain('12-provider')
    expect(document.body.textContent).not.toContain('all 12 AI model providers')
    expect(document.body.textContent).not.toContain('hide behind the sidebar Quotas pill')

    const standaloneActions = getPelagoQuotaStyleQuickActions()
    expect(standaloneActions[0]?.description).not.toContain('12-provider')

    useAppStore.setState({ settings: makeSettings({ pelagoEnabledExternalAgents: ['claude'] }) })
    rerender(<PelagoQuotaBarConfigurator />)
    expect(document.body.textContent).toContain('1-provider')
    expect(document.body.textContent).toContain('hide behind the sidebar Quotas pill')
    expect(getPelagoQuotaStyleQuickActions()[0]?.description).toContain('1 enabled provider')

    for (const entry of getPelagoQuotaBarSearchEntries()) {
      expect(entry.description ?? '').not.toContain('12-provider')
    }
  })

  it('hides external-CLI experimental toggles in ExperimentalPane and search when external agents are off', () => {
    const offEntries = getExperimentalPaneSearchEntries(
      { agentDashboard: false, terminalAttention: false },
      { enabledExternalAgents: [] }
    ).map((e) => e.title)
    expect(offEntries).not.toContain('Account order and auto-switching')
    expect(offEntries).not.toContain('Agent sleep')
    expect(offEntries).not.toContain('Shared Codex servers')

    const claudeEntries = getExperimentalPaneSearchEntries(
      { agentDashboard: false, terminalAttention: false },
      { enabledExternalAgents: ['claude'] }
    ).map((e) => e.title)
    expect(claudeEntries).toContain('Account order and auto-switching')
    expect(claudeEntries).toContain('Agent sleep')
    expect(claudeEntries).not.toContain('Shared Codex servers')

    const { rerender } = render(
      <ExperimentalPane
        settings={makeSettings({ pelagoEnabledExternalAgents: [] })}
        updateSettings={vi.fn()}
        optInOnlyExperimentRows={{ agentDashboard: false, terminalAttention: false }}
      />
    )
    expect(screen.queryByText('Account order and auto-switching')).toBeNull()
    expect(screen.queryByText('Agent sleep')).toBeNull()
    expect(screen.queryByText('Shared Codex servers')).toBeNull()
    expect(screen.queryByText('Pet')).toBeNull()

    rerender(
      <ExperimentalPane
        settings={makeSettings({ pelagoEnabledExternalAgents: ['codex'] })}
        updateSettings={vi.fn()}
        optInOnlyExperimentRows={{ agentDashboard: false, terminalAttention: false }}
      />
    )
    expect(screen.getByText('Account order and auto-switching')).toBeTruthy()
    expect(screen.getByText('Agent sleep')).toBeTruthy()
    expect(screen.getByText('Shared Codex servers')).toBeTruthy()
  })

  it('omits & Plugins from Hub rail label and domain sub-bar when Cloud Compat is off and strips help@stably.ai', () => {
    const { rerender } = render(
      <TooltipProvider>
        <AppRail listVisible={false} />
        <PelagoDomainSubBar />
      </TooltipProvider>
    )
    expect(
      screen.getByRole('navigation', { name: 'Hub — Automation, Events & Skills' })
    ).toBeTruthy()
    expect(document.body.innerHTML).not.toContain('& Plugins')

    useAppStore.setState({ settings: makeSettings({ pelagoCloudCompatEnabled: true }) })
    rerender(
      <TooltipProvider>
        <AppRail listVisible={false} />
        <PelagoDomainSubBar />
      </TooltipProvider>
    )
    expect(
      screen.getByRole('navigation', { name: 'Hub — Automation, Events, Skills & Plugins' })
    ).toBeTruthy()

    cleanup()
    render(
      <div>
        <AccountDeletionPreviewErrorNotice reason="failed" />
        <AccountDeletionSubmitFailureNotice failure="after-freeze" />
        <AccountDeletionBlockersBox teams={[]} openingTeam={false} onOpenTeam={vi.fn()} />
      </div>
    )
    expect(document.body.textContent).not.toContain('help@stably.ai')
    expect(document.body.innerHTML).not.toContain('mailto:help@stably.ai')
    expect(screen.getByRole('link', { name: 'Open Pelago Support' })).toHaveAttribute(
      'href',
      'https://github.com/UCAS-ZTC/Pelago/issues'
    )
  })
})

describe('W2-A [W1-D Integration] CombinedDiffToolbar dedicated IDE openRequestTabId fallback', () => {
  it('binds diffNotesSendMenuOpenRequest to viewStateScopeId ?? file.id when dedicated IDE editor is active', async () => {
    const worktreeId = 'repo::/wt'
    const fileId = `combined-uncommitted::${worktreeId}`
    const openTargetModeSpy = vi.spyOn(useAppStore.getState(), 'openAgentSendPopoverTargetMode')
    const baseProps = {
      activeGroupId: undefined,
      allSectionsCollapsed: false,
      branchCompare: null,
      commitCompare: null,
      commentOwner: { kind: 'worktree' as const, worktreeId, authority: SELF_LOCAL_AUTHORITY },
      diffCommentsForWorktree: [
        {
          id: 'note-1',
          worktreeId,
          filePath: 'src/index.ts',
          lineNumber: 12,
          body: 'Check null branch',
          createdAt: 1,
          side: 'modified' as const
        }
      ],
      diffShowWhitespace: false,
      diffWordWrap: false,
      file: {
        id: fileId,
        filePath: '/wt',
        relativePath: 'Changes',
        worktreeId,
        language: 'plaintext',
        isDirty: false,
        mode: 'diff' as const
      },
      fileTreeCollapsed: false,
      isAllMode: false,
      isBranchMode: false,
      isCommitMode: false,
      onOpenAlternateDiff: vi.fn(),
      onShowFileTree: vi.fn(),
      sectionCount: 1,
      setAllSectionsCollapsed: vi.fn(),
      sideBySide: false,
      toggleDiffShowWhitespace: vi.fn(),
      toggleDiffWordWrap: vi.fn(),
      toggleSideBySide: vi.fn()
    }

    // Without dedicated IDE mode and without a unified tab, request must stay unclaimed.
    setPelagoIdeDedicatedEditorWorktree(null, false)
    useAppStore.setState({
      activeWorktreeId: worktreeId,
      activeFileId: fileId,
      openFiles: [baseProps.file],
      unifiedTabsByWorktree: { [worktreeId]: [] },
      diffNotesSendMenuOpenRequest: {
        worktreeId,
        fileId,
        tabId: fileId,
        nonce: 1,
        issuedAt: Date.now()
      }
    })
    const { rerender } = render(
      <TooltipProvider>
        <CombinedDiffToolbar {...baseProps} />
      </TooltipProvider>
    )
    await Promise.resolve()
    expect(useAppStore.getState().diffNotesSendMenuOpenRequest?.tabId).toBe(fileId)
    expect(openTargetModeSpy).not.toHaveBeenCalled()

    // With dedicated IDE mode active, toolbar falls back to viewStateScopeId ?? file.id and claims the request.
    setPelagoIdeDedicatedEditorWorktree(worktreeId, true)
    rerender(
      <TooltipProvider>
        <CombinedDiffToolbar {...baseProps} />
      </TooltipProvider>
    )
    await vi.waitFor(() => {
      expect(useAppStore.getState().diffNotesSendMenuOpenRequest).toBeNull()
    })
    expect(openTargetModeSpy).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId, source: 'diff-notes' })
    )

    // Explicit viewStateScopeId takes precedence over file.id when dedicated IDE mode is active.
    useAppStore.setState({
      diffNotesSendMenuOpenRequest: {
        worktreeId,
        fileId,
        tabId: 'scope-custom',
        nonce: 2,
        issuedAt: Date.now()
      }
    })
    rerender(
      <TooltipProvider>
        <CombinedDiffToolbar {...baseProps} viewStateScopeId="scope-custom" />
      </TooltipProvider>
    )
    await vi.waitFor(() => {
      expect(useAppStore.getState().diffNotesSendMenuOpenRequest).toBeNull()
    })
    openTargetModeSpy.mockRestore()
  })
})
