// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { openPluginsFromShortcut } from '@/components/app-rail/open-plugins-shortcut'
import { buildDocPreviewShareControl } from '@/components/browser-pane/workspace-doc/doc-preview-artifact-share'
import {
  openPluginsSettings,
  togglePluginsSettings
} from '@/components/settings/navigation/open-plugins-settings'
import { renderPluginsSettingsSection } from '@/components/settings/page/settings-advanced-section-renderers'
import { useAppStore } from '@/store/index'
import { PelagoEngineeringNarrowDrawer } from './PelagoEngineeringNarrowDrawer'
import { PelagoIdeExplorerSidebar } from './PelagoIdeExplorerSidebar'
import { buildPelagoTopBarSubNav } from './use-pelago-topbar-tabs'

vi.mock('@/components/app-rail/use-pelago-rail-attention', () => ({
  usePelagoPublishedAttention: () => ({ activeDelegations: 0, workingAgents: 0, homeNeedsYou: 0 })
}))
vi.mock('@/components/right-sidebar/file-explorer/panel/FileExplorer', () => ({
  default: () => <div data-testid="file-explorer-stub" />
}))

const identityT = ((_key: string, fallback?: string) => fallback ?? _key) as Parameters<
  typeof buildPelagoTopBarSubNav
>[0]['t']

function setPluginFlags(flags: {
  pelagoCloudCompatEnabled: boolean
  pluginSystemEnabled?: boolean
}): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? {
          ...state.settings,
          pelagoCloudCompatEnabled: flags.pelagoCloudCompatEnabled,
          pluginSystemEnabled: flags.pluginSystemEnabled ?? false
        }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({
          pelagoCloudCompatEnabled: flags.pelagoCloudCompatEnabled,
          pluginSystemEnabled: flags.pluginSystemEnabled ?? false
        } as unknown as typeof state.settings)
  }))
}

beforeEach(() => {
  setPluginFlags({ pelagoCloudCompatEnabled: false, pluginSystemEnabled: false })
  useAppStore.setState({ activeView: 'ztc-dashboard' })
})

afterEach(() => {
  cleanup()
  setPluginFlags({ pelagoCloudCompatEnabled: false, pluginSystemEnabled: false })
  useAppStore.setState({ activeView: 'ztc-dashboard' })
})

describe('[P0-7] Plugins Cloud-Compat Quarantine across all 4 bypass surfaces', () => {
  it('hides Plugins tab in buildPelagoTopBarSubNav unless both cloudCompatEnabled and pluginSystemEnabled are true', () => {
    const offTabs = buildPelagoTopBarSubNav({
      activeView: 'skills',
      ztcSection: 'cards',
      sharedHubTab: 'memory',
      isWebClient: false,
      t: identityT
    }).tabs
    expect(offTabs.map((tab) => tab.id)).not.toContain('plugins')

    setPluginFlags({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: false })
    const cloudOnlyTabs = buildPelagoTopBarSubNav({
      activeView: 'skills',
      ztcSection: 'cards',
      sharedHubTab: 'memory',
      isWebClient: false,
      t: identityT
    }).tabs
    expect(cloudOnlyTabs.map((tab) => tab.id)).not.toContain('plugins')

    setPluginFlags({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: true })
    const enabledTabs = buildPelagoTopBarSubNav({
      activeView: 'skills',
      ztcSection: 'cards',
      sharedHubTab: 'memory',
      isWebClient: false,
      t: identityT
    }).tabs
    expect(enabledTabs.map((tab) => tab.id)).toContain('plugins')
  })

  it('[P2-49] hides legacy Schedules (automations) tab in default standalone mode and retains it in cloud-compat mode', () => {
    setPluginFlags({ pelagoCloudCompatEnabled: false, pluginSystemEnabled: false })
    const standaloneTabs = buildPelagoTopBarSubNav({
      activeView: 'ztc-dashboard',
      ztcSection: 'pipelines',
      sharedHubTab: 'memory',
      isWebClient: false,
      t: identityT
    }).tabs
    expect(standaloneTabs.map((tab) => tab.id)).toContain('pipelines')
    expect(standaloneTabs.map((tab) => tab.id)).toContain('events')
    expect(standaloneTabs.map((tab) => tab.id)).not.toContain('automations')

    setPluginFlags({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: false })
    const compatTabs = buildPelagoTopBarSubNav({
      activeView: 'ztc-dashboard',
      ztcSection: 'pipelines',
      sharedHubTab: 'memory',
      isWebClient: false,
      t: identityT
    }).tabs
    expect(compatTabs.map((tab) => tab.id)).toContain('automations')
  })

  it('hides Plugins drawer button in PelagoEngineeringNarrowDrawer unless both cloudCompatEnabled and pluginSystemEnabled are true', () => {
    const { rerender } = render(
      <PelagoEngineeringNarrowDrawer
        appVersion="0.1.18"
        activeView="terminal"
        isCodeProjectView
        projectsTreeActive={false}
        isWebClient={false}
        onOpenProjectsTree={vi.fn()}
        onOpenWhatsNew={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: 'Plugins' })).toBeNull()

    setPluginFlags({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: false })
    rerender(
      <PelagoEngineeringNarrowDrawer
        appVersion="0.1.18"
        activeView="terminal"
        isCodeProjectView
        projectsTreeActive={false}
        isWebClient={false}
        onOpenProjectsTree={vi.fn()}
        onOpenWhatsNew={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: 'Plugins' })).toBeNull()

    setPluginFlags({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: true })
    rerender(
      <PelagoEngineeringNarrowDrawer
        appVersion="0.1.18"
        activeView="terminal"
        isCodeProjectView
        projectsTreeActive={false}
        isWebClient={false}
        onOpenProjectsTree={vi.fn()}
        onOpenWhatsNew={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Plugins' })).toBeTruthy()
  })

  it('keeps PelagoIdeExplorerSidebar clean without Plugins when cloudCompatEnabled is false', () => {
    render(
      <TooltipProvider>
        <PelagoIdeExplorerSidebar
          activeTab="explorer"
          width={240}
          activeWorktreeId={null}
          isWebClient={false}
          worktreeSidebar={<div />}
        />
      </TooltipProvider>
    )
    expect(screen.queryByText('Plugins')).toBeNull()
  })

  it('no-ops openPluginsPage and openPluginsFromShortcut when cloudCompatEnabled is false', () => {
    useAppStore.getState().openPluginsPage()
    expect(useAppStore.getState().activeView).toBe('ztc-dashboard')

    openPluginsFromShortcut()
    expect(useAppStore.getState().activeView).toBe('ztc-dashboard')

    setPluginFlags({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: true })
    useAppStore.getState().openPluginsPage()
    expect(useAppStore.getState().activeView).toBe('plugins')
  })

  it('[P0-10] hides buildDocPreviewShareControl when cloudCompatEnabled is false', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal doc-preview grant stub for gate test.
    const grantLocation = {
      owner: {
        environmentId: 'env-1',
        fileAccess: 'worktree' as const,
        worktreeSelector: 'wt-1',
        worktreeRoot: '/tmp/repo'
      }
    } as unknown as Parameters<typeof buildDocPreviewShareControl>[1]

    expect(buildDocPreviewShareControl('/tmp/repo/index.html', grantLocation)).toBeUndefined()

    setPluginFlags({ pelagoCloudCompatEnabled: true })
    expect(buildDocPreviewShareControl('/tmp/repo/index.html', grantLocation)).toBeTruthy()
  })

  it('[Sec L-2] gates openPluginsSettings, togglePluginsSettings, and renderPluginsSettingsSection on pelagoCloudCompatEnabled', () => {
    openPluginsSettings()
    expect(useAppStore.getState().activeView).toBe('ztc-dashboard')
    togglePluginsSettings()
    expect(useAppStore.getState().activeView).toBe('ztc-dashboard')

    const mockContext = {
      model: {
        showDesktopOnlySettings: true,
        settings: { pelagoCloudCompatEnabled: false },
        updateSettingsOrThrow: vi.fn()
      },
      view: { isSectionMounted: () => true }
    } as unknown as Parameters<typeof renderPluginsSettingsSection>[0]
    expect(renderPluginsSettingsSection(mockContext)).toBeNull()

    setPluginFlags({ pelagoCloudCompatEnabled: true })
    openPluginsSettings()
    expect(useAppStore.getState().activeView).toBe('settings')
  })
})
