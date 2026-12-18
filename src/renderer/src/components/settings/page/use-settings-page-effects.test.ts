// @vitest-environment happy-dom

import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type { SettingsNavigationTarget } from '../navigation/settings-navigation-types'
import type { SettingsStoreModel } from './use-settings-store-model'
import type { SettingsInteractionController } from './use-settings-interaction-controller'
import { useSettingsPageEffects } from './use-settings-page-effects'
import { resolveInitialSettingsSectionId } from './settings-load-performance'

function runPageEffects(options: {
  cloudCompatEnabled: boolean
  target: SettingsNavigationTarget
  activeSectionId?: string
}) {
  const settings = {
    ...getDefaultSettings('/Users/test'),
    pelagoCloudCompatEnabled: options.cloudCompatEnabled
  }
  const mountedRef = { current: new Set<string>(['general']) }
  const setMountedSectionIds = vi.fn((updater: (prev: Set<string>) => Set<string>) => {
    mountedRef.current = updater(mountedRef.current)
  })
  const clearSettingsTarget = vi.fn()
  const consumeSettingsNavigation = vi.fn()
  const setGeneralSubPage = vi.fn()
  const setMcpServerSubPage = vi.fn()
  const setActiveSectionId = vi.fn()
  const setSettingsSearchQuery = vi.fn()
  const setHighlightedSettingsTarget = vi.fn()
  const setPendingNavRequestTick = vi.fn()

  const pendingNavSectionRef = { current: null as string | null }
  const pendingScrollTargetRef = { current: null as string | null }
  const pendingFocusTargetRef = { current: null as string | null }
  const pendingFocusWatchRef = { current: null as (() => void) | null }

  const model = {
    activeSectionId: options.activeSectionId ?? 'general',
    setActiveSectionId,
    setGeneralSubPage,
    setMcpServerSubPage,
    setSettingsSearchQuery,
    settingsHostScope: { target: { kind: 'local' as const }, available: true },
    clearSettingsTarget,
    fetchKeybindings: vi.fn(),
    fetchSettings: vi.fn(),
    keybindings: undefined,
    refreshModelStates: vi.fn().mockResolvedValue(undefined),
    repoIdToHostSelection: new Map(),
    repoIdToRepresentative: new Map(),
    setHighlightedSettingsTarget,
    setMountedSectionIds,
    setQuickCommandAddIntentSignal: vi.fn(),
    setRemoteServerAddIntentSignal: vi.fn(),
    consumeSettingsNavigation,
    setSettingsProjectHostSelection: vi.fn(),
    setSshHostAddIntentSignal: vi.fn(),
    setPendingNavRequestTick,
    setVoiceModelStatesLoading: vi.fn(),
    settings,
    settingsNavigationTarget: options.target,
    settingsProjectList: [],
    showDesktopOnlySettings: false
  } as unknown as SettingsStoreModel

  const interactions = {
    closeSettingsPageWithPromptGuard: vi.fn(),
    hasUnsavedSourceControlAiPromptChangesRef: { current: false },
    pendingNavSectionRef,
    pendingScrollTargetRef,
    pendingFocusTargetRef,
    pendingFocusWatchRef,
    promptDiscardSourceControlAiPromptChanges: vi.fn(() => true),
    searchInputRef: { current: null },
    shortcutsEscapeConfirmUntilRef: { current: 0 }
  } as unknown as SettingsInteractionController

  renderHook(() => useSettingsPageEffects(model, interactions))

  return {
    mountedSections: mountedRef.current,
    pendingNavSectionRef,
    pendingScrollTargetRef,
    clearSettingsTarget,
    consumeSettingsNavigation,
    setActiveSectionId,
    setGeneralSubPage,
    setPendingNavRequestTick
  }
}

describe('useSettingsPageEffects deep-link cloud quarantine', () => {
  it.each(['orca-account', 'share-skills', 'shared-links', 'artifacts', 'plugins'] as const)(
    'redirects deep-link to quarantined pane %s to general when pelagoCloudCompatEnabled is false',
    (pane) => {
      const result = runPageEffects({
        cloudCompatEnabled: false,
        target: { pane, repoId: null, sectionId: `${pane}-anchor` }
      })

      expect(result.pendingNavSectionRef.current).toBe('general')
      expect(result.pendingScrollTargetRef.current).toBe('general')
      expect(result.consumeSettingsNavigation).toHaveBeenCalledWith({
        pane: 'general',
        repoId: null
      })
      expect(result.mountedSections.has('general')).toBe(true)
      expect(result.mountedSections.has(pane)).toBe(false)
      expect(result.clearSettingsTarget).toHaveBeenCalledTimes(1)
      expect(result.setPendingNavRequestTick).toHaveBeenCalledTimes(1)
    }
  )

  it('allows deep-linking to non-quarantined panes when pelagoCloudCompatEnabled is false', () => {
    const result = runPageEffects({
      cloudCompatEnabled: false,
      target: { pane: 'privacy', repoId: null, sectionId: 'privacy-diagnostics' }
    })

    expect(result.pendingNavSectionRef.current).toBe('privacy')
    expect(result.pendingScrollTargetRef.current).toBe('privacy-diagnostics')
    expect(result.mountedSections.has('privacy')).toBe(true)
  })

  it('allows deep-linking to cloud panes when pelagoCloudCompatEnabled is true', () => {
    const result = runPageEffects({
      cloudCompatEnabled: true,
      target: { pane: 'orca-account', repoId: null }
    })

    expect(result.pendingNavSectionRef.current).toBe('orca-account')
    expect(result.pendingScrollTargetRef.current).toBe('orca-account')
    expect(result.mountedSections.has('orca-account')).toBe(true)
  })

  it('[E-P2-6] resolves deep-link initial section directly to appearance and updates activeSectionId immediately without flashing general', () => {
    const settings = { ...getDefaultSettings('/Users/test'), pelagoCloudCompatEnabled: false }
    expect(
      resolveInitialSettingsSectionId(settings, { pane: 'appearance', repoId: null }, new Map())
    ).toBe('appearance')
    expect(
      resolveInitialSettingsSectionId(
        settings,
        { pane: 'appearance', repoId: null, intent: 'toggle' },
        new Map()
      )
    ).toBe('general')

    const result = runPageEffects({
      cloudCompatEnabled: false,
      target: { pane: 'appearance', repoId: null }
    })
    expect(result.setActiveSectionId).toHaveBeenCalledWith('appearance')
    expect(result.mountedSections.has('appearance')).toBe(true)
  })
})
