// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { Palette, SlidersHorizontal } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SourceControlTextGenerationDialogForm } from '@/components/right-sidebar/source-control/ai/text-generation-dialog-form'
import { AgentCatalogRow } from '@/components/settings/agents/launch/AgentCatalogRow'
import { renderSettingsLoading, renderSettingsPage } from '@/components/settings/page/settings-page-renderer'
import type { SettingsRenderContext } from '@/components/settings/page/settings-render-context'
import type { SettingsInteractionController } from '@/components/settings/page/use-settings-interaction-controller'
import { getTerminalAppearanceSearchEntries } from '@/components/settings/terminal/terminal-search'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { SettingsSidebar } from './SettingsSidebar'

vi.mock('@/components/settings/page/settings-lazy-section-groups', () => ({
  ActiveSettingsSectionContent: () => <div data-testid="active-settings-stub" />
}))

const initialStoreState = useAppStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStoreState, true)
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/tmp/pelago-domain-e-test'),
      pelagoCloudCompatEnabled: false,
      pelagoEnabledExternalAgents: []
    },
    settingsSearchQuery: '',
    settingsSearchInputQuery: ''
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStoreState, true)
})

describe('Domain E fixes (E-02, E-P2-2, E-P2-5, E-P2-6, E-P2-8)', () => {
  it('[E-02] uses overflow-clip instead of overflow-hidden on .settings-view-shell and outer flex wrapper', () => {
    const interactions = {
      setSettingsRootNode: vi.fn(),
      setContentScrollNode: vi.fn(),
      searchInputRef: { current: null },
      closeSettingsPageWithPromptGuard: vi.fn(),
      contentScrollElement: null
    } as unknown as SettingsInteractionController

    const { unmount } = render(renderSettingsLoading(interactions))
    const loadingShell = document.querySelector('.settings-view-shell')
    expect(loadingShell?.className).toContain('overflow-clip')
    expect(loadingShell?.className).not.toContain('overflow-hidden')
    unmount()

    const context = {
      model: {
        settings: getDefaultSettings('/tmp/pelago-domain-e-test'),
        activeSectionId: 'shortcuts',
        settingsNavigationTarget: null,
        settingsSearchQuery: '',
        generalSubPage: null,
        mcpServerSubPage: null,
        setMcpServerSubPage: vi.fn(),
        isWebClient: false,
        settingsHostScope: { target: { kind: 'local' }, available: true },
        runtimeEnvironments: [],
        setSettingsHostChoice: vi.fn()
      },
      interactions,
      navigation: {
        navSections: [{ id: 'shortcuts', title: 'Shortcuts' }],
        visibleNavSections: [{ id: 'shortcuts', title: 'Shortcuts' }],
        searchCandidates: []
      },
      actions: {
        scrollToSection: vi.fn(),
        openSettingsSearchResult: vi.fn()
      },
      view: {
        generalNavGroups: [],
        repoNavSections: [],
        isFocusedShortcutsPane: true,
        isFocusedSetupGuidePane: false,
        isWidePluginsPane: false
      }
    } as unknown as SettingsRenderContext

    render(renderSettingsPage(context))
    const shell = document.querySelector('.settings-view-shell')
    expect(shell?.className).toContain('overflow-clip')
    expect(shell?.className).not.toContain('overflow-hidden')
    expect(shell?.querySelectorAll('.overflow-hidden').length).toBe(0)
  })

  it('[E-P2-2] hides CLI arguments input in SourceControlTextGenerationDialogForm when agent is pelago-direct', () => {
    const settings = getDefaultSettings('/tmp/pelago-domain-e-test')
    const { rerender } = render(
      <SourceControlTextGenerationDialogForm
        actionId="commitMessage"
        generateLabel="Generate"
        settings={settings}
        repo={null}
        baseParams={{
          agentId: 'pelago-direct',
          model: 'default',
          commandInputTemplate: '{basePrompt}'
        }}
        saveTargets={[]}
        onGenerate={vi.fn()}
        onOpenChange={vi.fn()}
        onSaveDefaults={vi.fn()}
      />
    )
    expect(screen.queryByLabelText('CLI arguments')).toBeNull()

    rerender(
      <SourceControlTextGenerationDialogForm
        key="claude-form"
        actionId="commitMessage"
        generateLabel="Generate"
        settings={settings}
        repo={null}
        baseParams={{
          agentId: 'claude',
          model: 'sonnet',
          commandInputTemplate: '{basePrompt}'
        }}
        saveTargets={[]}
        onGenerate={vi.fn()}
        onOpenChange={vi.fn()}
        onSaveDefaults={vi.fn()}
      />
    )
    expect(screen.getByLabelText('CLI arguments')).toBeTruthy()
  })

  it('[E-P2-5] hides Claude Code terminal theme sync search entry unless claude is enabled in pelagoEnabledExternalAgents', () => {
    const offTitles = getTerminalAppearanceSearchEntries({
      showDesktopThemeImports: true,
      pelagoEnabledExternalAgents: []
    }).map((entry) => entry.title)
    expect(offTitles).not.toContain('Match Claude Code to terminal theme')

    const onTitles = getTerminalAppearanceSearchEntries({
      showDesktopThemeImports: true,
      pelagoEnabledExternalAgents: ['claude']
    }).map((entry) => entry.title)
    expect(onTitles).toContain('Match Claude Code to terminal theme')
  })

  it('[E-P2-6] blurs a previously focused inactive sidebar button when activeSectionId changes on deep link', () => {
    const groups = [
      {
        id: 'company-appearance',
        title: 'Company & Appearance',
        sections: [
          { id: 'general', title: 'General', icon: SlidersHorizontal },
          { id: 'appearance', title: 'Appearance', icon: Palette }
        ]
      }
    ]
    const settings = getDefaultSettings('/tmp/pelago-domain-e-test')
    const { rerender } = render(
      <SettingsSidebar
        settings={settings}
        activeSectionId="general"
        generalGroups={groups}
        repoSections={[]}
        searchCandidates={[]}
        onBack={vi.fn()}
        onSelectSection={vi.fn()}
        onOpenSearchResult={vi.fn()}
      />
    )

    const generalBtn = screen.getByRole('button', { name: 'General' })
    generalBtn.focus()
    expect(document.activeElement).toBe(generalBtn)

    rerender(
      <SettingsSidebar
        settings={settings}
        activeSectionId="appearance"
        generalGroups={groups}
        repoSections={[]}
        searchCandidates={[]}
        onBack={vi.fn()}
        onSelectSection={vi.fn()}
        onOpenSearchResult={vi.fn()}
      />
    )
    expect(document.activeElement).not.toBe(generalBtn)
    expect(screen.getByRole('button', { name: 'Appearance' }).getAttribute('data-current')).toBe(
      'true'
    )
    expect(generalBtn.getAttribute('data-current')).toBeNull()
  })

  it('[E-P2-8] renders a literal space between CLI command and permission flags in AgentCatalogRow', () => {
    const { container, rerender } = render(
      <AgentCatalogRow
        agentId="codex"
        label="Codex"
        homepageUrl="https://openai.com"
        defaultCmd="codex"
        defaultArgs="--dangerously-bypass-approvals-and-sandbox"
        defaultEnv={{}}
        isDetected={true}
        isEnabled={true}
        cmdOverride={undefined}
        argsOverride="--dangerously-bypass-approvals-and-sandbox"
        envOverride={{}}
        onSetEnabled={vi.fn()}
        onSaveOverride={vi.fn()}
        onSaveArgs={vi.fn()}
        onSaveEnv={vi.fn()}
        expanded={false}
        onExpandedChange={vi.fn()}
      />
    )
    expect(container.textContent).toContain('codex --dangerously-bypass-approvals-and-sandbox')
    expect(container.textContent).not.toContain('codex--dangerously-bypass-approvals-and-sandbox')

    rerender(
      <AgentCatalogRow
        agentId="cursor"
        label="Cursor Agent"
        homepageUrl="https://cursor.com"
        defaultCmd="cursor-agent"
        defaultArgs="--yolo"
        defaultEnv={{}}
        isDetected={true}
        isEnabled={true}
        cmdOverride={undefined}
        argsOverride="--yolo"
        envOverride={{}}
        onSetEnabled={vi.fn()}
        onSaveOverride={vi.fn()}
        onSaveArgs={vi.fn()}
        onSaveEnv={vi.fn()}
        expanded={false}
        onExpandedChange={vi.fn()}
      />
    )
    expect(container.textContent).toContain('cursor-agent --yolo')
    expect(container.textContent).not.toContain('cursor-agent--yolo')
  })
})
