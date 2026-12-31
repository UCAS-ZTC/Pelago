// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SlidersHorizontal } from 'lucide-react'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { SettingsNavSection } from '@/components/settings/navigation/settings-navigation-types'
import { useWorktreeJumpPaletteProjectTargets } from './use-worktree-jump-palette-project-targets'

function makeSection(id: string, title: string): SettingsNavSection {
  return {
    id,
    title,
    description: `${title} settings`,
    icon: SlidersHorizontal,
    searchEntries: [{ title }],
    group: 'setup'
  }
}

function makeInput(cloudCompatEnabled: boolean) {
  const settingsSections: SettingsNavSection[] = [
    makeSection('general', 'General'),
    makeSection('models', 'Model Routing Center'),
    makeSection('orca-account', 'Orca Account'),
    makeSection('share-skills', 'Share Skills'),
    makeSection('shared-links', 'Shared links'),
    makeSection('artifacts', 'Artifacts'),
    makeSection('plugins', 'Plugins'),
    {
      ...makeSection('experimental', 'Experimental'),
      searchEntries: [{ title: 'Cloud VM', targetSectionId: 'ephemeral-vms' }]
    },
    {
      ...makeSection('voice', 'Voice'),
      searchEntries: [
        { title: 'Dictation mode', targetSectionId: 'voice-dictation-mode' },
        { title: 'OpenAI transcription', targetSectionId: 'voice-speech-model' }
      ]
    }
  ]

  return {
    settings: {
      ...getDefaultSettings('/Users/test'),
      pelagoCloudCompatEnabled: cloudCompatEnabled
    },
    settingsSections,
    pluginCommands: [],
    pluginNewFiles: [],
    workspaces: [],
    repos: [],
    worktreesByRepo: {},
    pendingVmRepoIds: new Set<string>(),
    detectedWorktreesByRepo: {},
    worktreeVisibilityDefaultsByHost: {},
    pendingWorktreeCreations: {},
    projectGroups: [],
    projects: [],
    projectHostSetups: [],
    hasQuery: false,
    deferredQuery: '',
    filterPredicate: null,
    groupHostIdByGroupId: new Map<string, string>(),
    defaultHostId: 'local'
  } as unknown as Parameters<typeof useWorktreeJumpPaletteProjectTargets>[0]
}

describe('useWorktreeJumpPaletteProjectTargets cloud quarantine', () => {
  it('excludes cloud-only Settings panes and plugin jump when pelagoCloudCompatEnabled is false', () => {
    const { result } = renderHook(() => useWorktreeJumpPaletteProjectTargets(makeInput(false)))

    const settingIds = result.current.settingsResults.map((item) => item.sectionId)
    expect(settingIds).toContain('general')
    expect(settingIds).toContain('models')
    expect(settingIds).not.toContain('orca-account')
    expect(settingIds).not.toContain('share-skills')
    expect(settingIds).not.toContain('shared-links')
    expect(settingIds).not.toContain('artifacts')
    expect(settingIds).not.toContain('plugins')
    const targetIds = result.current.settingsResults.map((item) => item.targetSectionId)
    expect(targetIds).not.toContain('ephemeral-vms')
    expect(targetIds).not.toContain('voice-speech-model')
    expect(targetIds).toContain('voice-dictation-mode')

    const actionIds = result.current.actionResults.map((action) => action.id)
    expect(actionIds).toContain('pelago-open-artifacts')
    expect(actionIds).not.toContain('pelago-open-plugins')
  })

  it('includes cloud-only Settings panes and plugin jump when pelagoCloudCompatEnabled is true', () => {
    const { result } = renderHook(() => useWorktreeJumpPaletteProjectTargets(makeInput(true)))

    const settingIds = result.current.settingsResults.map((item) => item.sectionId)
    expect(settingIds).toContain('orca-account')
    expect(settingIds).toContain('share-skills')
    expect(settingIds).toContain('shared-links')
    expect(settingIds).toContain('artifacts')
    expect(settingIds).toContain('plugins')
    const targetIds = result.current.settingsResults.map((item) => item.targetSectionId)
    expect(targetIds).toContain('ephemeral-vms')
    expect(targetIds).toContain('voice-speech-model')

    const actionIds = result.current.actionResults.map((action) => action.id)
    expect(actionIds).toContain('pelago-open-artifacts')
    expect(actionIds).toContain('pelago-open-plugins')
  })
})
