// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { Settings } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { useAppStore } from '@/store/index'
import { SettingsSidebar } from './SettingsSidebar'
import { SettingsSearchResultsList } from './SettingsSidebarSearch'
import { useSettingsPageEffects } from '../page/use-settings-page-effects'

vi.mock('@/hooks/use-ui-language', () => ({}))

const initialStore = useAppStore.getState()

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStore, true)
})

describe('SettingsSidebar keyboard focus preservation and Cmd/Ctrl+F search refocus', () => {
  it('keeps keyboard focus on a settings sidebar item when activeSectionId changes instead of blurring to body', () => {
    const generalGroups = [
      {
        id: 'app',
        title: 'App',
        sections: [
          {
            id: 'general',
            title: 'General',
            description: 'General',
            icon: Settings,
            group: 'app' as const,
            searchEntries: []
          },
          {
            id: 'appearance',
            title: 'Appearance',
            description: 'Appearance',
            icon: Settings,
            group: 'app' as const,
            searchEntries: []
          }
        ]
      }
    ]
    const baseProps = {
      settings: null,
      activeSectionId: 'general',
      generalGroups,
      repoSections: [],
      searchCandidates: [],
      searchQuery: '',
      onSearchQueryChange: vi.fn(),
      searchResults: [],
      hiddenSearchResultCount: 0,
      searchPending: false,
      onSelectSection: vi.fn(),
      onSelectSearchResult: vi.fn(),
      onOpenSearchResult: vi.fn(),
      onBack: vi.fn()
    }

    const { rerender } = render(<SettingsSidebar {...baseProps} />)
    const appearanceBtn = screen.getByRole('button', { name: 'Appearance' })
    appearanceBtn.focus()
    expect(document.activeElement).toBe(appearanceBtn)

    // External section change while user has keyboard focus on another nav item must NOT blur it to body.
    rerender(
      <SettingsSidebar
        {...baseProps}
        activeSectionId="general"
        repoSections={[{ id: 'repo:1', title: 'Repo 1', icon: Settings, group: 'projects' as const } as never]}
      />
    )
    expect(document.activeElement).toBe(appearanceBtn)
  })

  it('allows settings.search (Ctrl+F / Cmd+F) to refocus and select the search box even while search results listbox is visible', () => {
    useAppStore.setState({ activeModal: 'none' })
    const section = {
      id: 'appearance',
      title: 'Appearance',
      description: 'Theme settings',
      icon: Settings,
      group: 'app' as const,
      searchEntries: []
    }
    const input = document.createElement('input')
    input.value = 'theme'
    document.body.appendChild(input)
    const selectSpy = vi.spyOn(input, 'select')
    const searchInputRef = { current: input }

    const { container } = render(
      <SettingsSearchResultsList
        results={[
          {
            key: 'appearance:pane',
            targetId: 'appearance',
            section,
            entry: { title: 'Appearance', description: 'Theme settings' },
            isPane: true
          }
        ]}
        domainJumps={[]}
        selectedIndex={0}
        query="theme"
        listboxId="settings-search-listbox"
        getOptionId={(i) => `opt-${i}`}
        repoSectionById={new Map()}
        groupTitleById={new Map([['app', 'App']])}
        hiddenResultCount={0}
        pending={false}
        onSelect={vi.fn()}
      />
    )

    const listbox = container.querySelector('#settings-search-listbox') as HTMLElement
    expect(listbox).not.toBeNull()
    listbox.getClientRects = () =>
      ({
        length: 1,
        0: { width: 200, height: 100 },
        item: () => ({ width: 200, height: 100 }),
        [Symbol.iterator]: function* () {
          yield { width: 200, height: 100 }
        }
      }) as unknown as DOMRectList

    // Settings sidebar search results are page content, not a modal overlay.
    expect(hasVisibleOverlay()).toBe(false)

    renderHook(() =>
      useSettingsPageEffects(
        {
          activeSectionId: 'appearance',
          setActiveSectionId: vi.fn(),
          setGeneralSubPage: vi.fn(),
          setMcpServerSubPage: vi.fn(),
          setSettingsSearchQuery: vi.fn(),
          settingsHostScope: { target: { kind: 'local' } },
          clearSettingsTarget: vi.fn(),
          fetchKeybindings: vi.fn(),
          fetchSettings: vi.fn(),
          keybindings: initialStore.keybindings,
          refreshModelStates: vi.fn(async () => {}),
          repoIdToHostSelection: new Map(),
          repoIdToRepresentative: new Map(),
          setHighlightedSettingsTarget: vi.fn(),
          setMountedSectionIds: vi.fn(),
          setQuickCommandAddIntentSignal: vi.fn(),
          setRemoteServerAddIntentSignal: vi.fn(),
          consumeSettingsNavigation: vi.fn(),
          setSettingsProjectHostSelection: vi.fn(),
          setSshHostAddIntentSignal: vi.fn(),
          setPendingNavRequestTick: vi.fn(),
          setVoiceModelStatesLoading: vi.fn(),
          settings: null,
          settingsNavigationTarget: null,
          settingsProjectList: [],
          showDesktopOnlySettings: false
        } as never,
        {
          closeSettingsPageWithPromptGuard: vi.fn(),
          hasUnsavedSourceControlAiPromptChangesRef: { current: false },
          pendingNavSectionRef: { current: null },
          pendingScrollTargetRef: { current: null },
          pendingFocusTargetRef: { current: null },
          pendingFocusWatchRef: { current: null },
          promptDiscardSourceControlAiPromptChanges: vi.fn(async () => true),
          searchInputRef,
          shortcutsEscapeConfirmUntilRef: { current: 0 }
        } as never
      )
    )

    input.blur()
    fireEvent.keyDown(document, {
      key: 'f',
      ...(getShortcutPlatform() === 'darwin' ? { metaKey: true } : { ctrlKey: true })
    })
    expect(document.activeElement).toBe(input)
    expect(selectSpy).toHaveBeenCalled()
    input.remove()
  })
})
