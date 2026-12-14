// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react'
import { SlidersHorizontal } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { SettingsNavSection } from './settings-navigation-types'
import type { SettingsStoreModel } from '../page/use-settings-store-model'
import type { SettingsInteractionController } from '../page/use-settings-interaction-controller'

const mockSections: SettingsNavSection[] = [
  {
    id: 'general',
    title: 'General',
    description: 'General defaults',
    icon: SlidersHorizontal,
    searchEntries: [{ title: 'General' }],
    group: 'setup'
  },
  {
    id: 'orca-account',
    title: 'Orca Account',
    description: 'Cloud sign-in',
    icon: SlidersHorizontal,
    searchEntries: [{ title: 'Orca Account', keywords: ['cloud', 'share'] }],
    group: 'setup'
  },
  {
    id: 'artifacts',
    title: 'Artifacts',
    description: 'Publish public artifact links',
    icon: SlidersHorizontal,
    searchEntries: [{ title: 'Artifacts', keywords: ['artifact', 'share'] }],
    group: 'workflows'
  },
  {
    id: 'share-skills',
    title: 'Share Skills',
    description: 'Share skills via unlisted links',
    icon: SlidersHorizontal,
    searchEntries: [{ title: 'Share Skills', keywords: ['skill', 'share'] }],
    group: 'workflows'
  },
  {
    id: 'shared-links',
    title: 'Shared links',
    description: 'Published links',
    icon: SlidersHorizontal,
    searchEntries: [{ title: 'Shared links', keywords: ['share', 'links'] }],
    group: 'workflows'
  },
  {
    id: 'plugins',
    title: 'Plugins',
    description: 'Install and manage Orca plugins',
    icon: SlidersHorizontal,
    searchEntries: [{ title: 'Plugins', keywords: ['plugin', 'share'] }],
    group: 'experimental'
  }
]

vi.mock('@/components/settings/navigation/useSettingsNavigationMetadata', () => ({
  useSettingsNavigationMetadata: () => mockSections
}))

import { useSettingsNavigationModel } from './use-settings-navigation-model'

function makeModel(overrides: {
  pelagoCloudCompatEnabled: boolean
  settingsSearchQuery?: string
}): SettingsStoreModel {
  const settings = {
    ...getDefaultSettings('/Users/test'),
    pelagoCloudCompatEnabled: overrides.pelagoCloudCompatEnabled
  }
  return {
    settings,
    repos: [],
    projects: [],
    projectHostSetups: [],
    settingsHostScope: { target: { kind: 'local' }, available: true },
    optInOnlyExperimentRows: { agentDashboard: false, terminalAttention: false },
    orchestrationSkill: { installed: false, loading: false },
    linearSkill: { installed: false, loading: false, skills: [] },
    computerUseSkill: { installed: false, loading: false },
    linearConnected: false,
    showDesktopOnlySettings: true,
    skillFreshnessApplies: false,
    skillPlan: null,
    voiceModelStatesLoading: false,
    modelStates: [],
    prevScrollbackRows: settings.terminalScrollbackRows,
    setPrevScrollbackRows: vi.fn(),
    setScrollbackMode: vi.fn(),
    settingsSearchQuery: overrides.settingsSearchQuery ?? '',
    hasUnsavedCommitPromptChanges: false,
    hasUnsavedBranchPromptChanges: false,
    hasUnsavedChatPromptChanges: false,
    mountedSectionIds: new Set(['general']),
    activeSectionId: 'general'
  } as unknown as SettingsStoreModel
}

const mockInteractions = {
  pendingNavSectionRef: { current: null }
} as unknown as SettingsInteractionController

describe('useSettingsNavigationModel cloud quarantine in Settings search', () => {
  it('excludes all cloud-only panes from searchCandidates and search-filtered visibleNavSections when cloud compat is off', () => {
    const { result } = renderHook(() =>
      useSettingsNavigationModel(
        makeModel({ pelagoCloudCompatEnabled: false, settingsSearchQuery: 'share' }),
        mockInteractions
      )
    )

    const candidateSectionIds = new Set(result.current.searchCandidates.map((c) => c.section.id))
    expect(candidateSectionIds.has('general')).toBe(true)
    expect(candidateSectionIds.has('orca-account')).toBe(false)
    expect(candidateSectionIds.has('artifacts')).toBe(false)
    expect(candidateSectionIds.has('share-skills')).toBe(false)
    expect(candidateSectionIds.has('shared-links')).toBe(false)
    expect(candidateSectionIds.has('plugins')).toBe(false)

    const visibleIds = result.current.visibleNavSections.map((s) => s.id)
    expect(visibleIds).not.toContain('orca-account')
    expect(visibleIds).not.toContain('artifacts')
    expect(visibleIds).not.toContain('share-skills')
    expect(visibleIds).not.toContain('shared-links')
    expect(visibleIds).not.toContain('plugins')
  })

  it('includes cloud-only panes in searchCandidates and visibleNavSections when cloud compat is on', () => {
    const { result } = renderHook(() =>
      useSettingsNavigationModel(
        makeModel({ pelagoCloudCompatEnabled: true, settingsSearchQuery: 'share' }),
        mockInteractions
      )
    )

    const candidateSectionIds = new Set(result.current.searchCandidates.map((c) => c.section.id))
    expect(candidateSectionIds.has('orca-account')).toBe(true)
    expect(candidateSectionIds.has('artifacts')).toBe(true)
    expect(candidateSectionIds.has('share-skills')).toBe(true)
    expect(candidateSectionIds.has('shared-links')).toBe(true)
    expect(candidateSectionIds.has('plugins')).toBe(true)

    const visibleIds = result.current.visibleNavSections.map((s) => s.id)
    expect(visibleIds).toContain('share-skills')
    expect(visibleIds).toContain('shared-links')
    expect(visibleIds).toContain('artifacts')
  })
})
