import { cancelSettingsListReveal } from '../section-layout/settings-list-scroll'
import { resolveGeneralSubPage } from '../general/general-sub-pages'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useEffect } from 'react'
import { ORCA_AUTOMATIC_UPDATE_PREPARE_EVENT } from '../../../../../shared/updater/updater-renderer-events'
import { toast } from 'sonner'
import { useAppStore } from '../../../store/index'
import { keybindingMatchesAction } from '../../../../../shared/keybindings/matching'
import { resolveAppearanceAccordionDeepLink } from '../appearance/appearance-usage-percentage-search'
import { registerWindowCloseGuard } from '../../../app-shell/shutdown/window-close-request-coordinator'
import { isIntentionalAppRestartInProgress } from '@/app-shell/updates/updater-beforeunload'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import { hasVisibleOverlay } from '@/lib/overlay-interaction/visible-overlay'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { translate } from '@/i18n/i18n'
import {
  getSettingsTargetHostSelection,
  resolveSettingsTargetRepoId
} from '../navigation/settings-project-list'
import type { SettingsStoreModel } from './use-settings-store-model'
import type { SettingsInteractionController } from './use-settings-interaction-controller'
import {
  getSettingsSectionId,
  SHORTCUTS_ESCAPE_CONFIRM_TOAST_ID,
  SHORTCUTS_ESCAPE_CONFIRM_WINDOW_MS
} from '../navigation/settings-navigation-foundations'
import {
  cancelPendingSettingsTargetFocus,
  holdSettingsTargetFocusRequest
} from '../navigation/settings-target-focus'
import { resolveCloudSafeSettingsTarget } from '../navigation/pelago-cloud-compat-settings-quarantine'

function isSettingsShortcutBlocked(event: KeyboardEvent): boolean {
  return (
    event.defaultPrevented ||
    isImeOwnedKeyboardEvent(event) ||
    useAppStore.getState().activeModal !== 'none' ||
    hasVisibleOverlay()
  )
}

export function useSettingsPageEffects(
  model: SettingsStoreModel,
  interactions: SettingsInteractionController
): void {
  const {
    activeSectionId,
    setActiveSectionId,
    setGeneralSubPage,
    setMcpServerSubPage,
    setSettingsSearchQuery,
    settingsHostScope,
    clearSettingsTarget,
    fetchKeybindings,
    fetchSettings,
    keybindings,
    refreshModelStates,
    repoIdToHostSelection,
    repoIdToRepresentative,
    setHighlightedSettingsTarget,
    setMountedSectionIds,
    setQuickCommandAddIntentSignal,
    setRemoteServerAddIntentSignal,
    consumeSettingsNavigation,
    setSettingsProjectHostSelection,
    setSshHostAddIntentSignal,
    setPendingNavRequestTick,
    setVoiceModelStatesLoading,
    settings,
    settingsNavigationTarget,
    settingsProjectList,
    showDesktopOnlySettings
  } = model
  const {
    closeSettingsPageWithPromptGuard,
    hasUnsavedSourceControlAiPromptChangesRef,
    pendingNavSectionRef,
    pendingScrollTargetRef,
    pendingFocusTargetRef,
    pendingFocusWatchRef,
    promptDiscardSourceControlAiPromptChanges,
    searchInputRef,
    shortcutsEscapeConfirmUntilRef
  } = interactions

  useEffect(() => {
    if (activeSectionId !== 'general') {
      setGeneralSubPage(null)
    }
  }, [activeSectionId, setGeneralSubPage])

  // A server's page is one host's; another host or section goes back to the list.
  const settingsHostKey = runtimeTargetEnvironmentId(settingsHostScope.target)
  useEffect(() => {
    setMcpServerSubPage((page) =>
      page && activeSectionId === 'mcp-servers' && page.host === settingsHostKey ? page : null
    )
  }, [activeSectionId, settingsHostKey, setMcpServerSubPage])

  useEffect(() => {
    fetchSettings()
    fetchKeybindings()
  }, [fetchKeybindings, fetchSettings])

  useEffect(() => {
    if (!showDesktopOnlySettings) {
      setVoiceModelStatesLoading(false)
      return
    }
    let canceled = false
    // An empty pre-scan state does not mean speech models are missing.
    setVoiceModelStatesLoading(true)
    void refreshModelStates().finally(() => {
      if (!canceled) {
        setVoiceModelStatesLoading(false)
      }
    })
    return () => {
      canceled = true
    }
  }, [refreshModelStates, setVoiceModelStatesLoading, showDesktopOnlySettings])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      // Nested overlays, active modals, and IME composition own Escape before Settings page exit.
      if (event.key !== 'Escape' || isSettingsShortcutBlocked(event)) {
        return
      }
      if (activeSectionId === 'shortcuts') {
        event.preventDefault()
        const now = Date.now()
        if (now <= shortcutsEscapeConfirmUntilRef.current) {
          shortcutsEscapeConfirmUntilRef.current = 0
          toast.dismiss(SHORTCUTS_ESCAPE_CONFIRM_TOAST_ID)
          void closeSettingsPageWithPromptGuard()
          return
        }
        shortcutsEscapeConfirmUntilRef.current = now + SHORTCUTS_ESCAPE_CONFIRM_WINDOW_MS
        toast.info(
          translate(
            'auto.components.settings.Settings.acc7bbdefd',
            'Press ESC again to exit settings'
          ),
          {
            id: SHORTCUTS_ESCAPE_CONFIRM_TOAST_ID,
            duration: SHORTCUTS_ESCAPE_CONFIRM_WINDOW_MS,
            className: 'whitespace-nowrap'
          }
        )
        return
      }
      void closeSettingsPageWithPromptGuard()
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [activeSectionId, closeSettingsPageWithPromptGuard, shortcutsEscapeConfirmUntilRef])

  // Use the discard dialog for close/quit; a bare unload veto offers no way to resolve dirty state.
  useEffect(() => {
    const protectDraft = (event: Event): void => {
      if (hasUnsavedSourceControlAiPromptChangesRef.current) {
        event.preventDefault()
      }
    }
    window.addEventListener(ORCA_AUTOMATIC_UPDATE_PREPARE_EVENT, protectDraft)
    const unregisterCloseGuard = registerWindowCloseGuard(() => {
      if (isIntentionalAppRestartInProgress()) {
        return true
      }
      if (!hasUnsavedSourceControlAiPromptChangesRef.current) {
        return true
      }
      return promptDiscardSourceControlAiPromptChanges()
    })
    return () => {
      unregisterCloseGuard()
      window.removeEventListener(ORCA_AUTOMATIC_UPDATE_PREPARE_EVENT, protectDraft)
    }
  }, [hasUnsavedSourceControlAiPromptChangesRef, promptDiscardSourceControlAiPromptChanges])

  useEffect(() => {
    const handleFindShortcut = (event: KeyboardEvent): void => {
      if (isSettingsShortcutBlocked(event)) {
        return
      }
      if (!keybindingMatchesAction('settings.search', event, getShortcutPlatform(), keybindings)) {
        return
      }
      const input = searchInputRef.current
      if (!input) {
        return
      }
      event.preventDefault()
      input.focus()
      input.select()
    }

    document.addEventListener('keydown', handleFindShortcut)
    return () => document.removeEventListener('keydown', handleFindShortcut)
  }, [keybindings, searchInputRef])

  useEffect(() => {
    if (!settings || !settingsNavigationTarget) {
      return
    }

    const rawPaneSectionId = getSettingsSectionId(
      settingsNavigationTarget.pane,
      settingsNavigationTarget.repoId,
      repoIdToRepresentative,
      settingsNavigationTarget.sectionId
    )
    const { target, paneSectionId } = resolveCloudSafeSettingsTarget(
      settingsNavigationTarget,
      rawPaneSectionId,
      settings.pelagoCloudCompatEnabled === true
    )
    if (target.intent === 'toggle' && activeSectionId === paneSectionId) {
      clearSettingsTarget()
      void closeSettingsPageWithPromptGuard()
      return
    }
    // Select the repo’s host before scrolling so host-specific anchors exist.
    const targetRepoId = resolveSettingsTargetRepoId(target, repoIdToHostSelection.keys())
    if (targetRepoId) {
      const hostSelection = target.hostId
        ? getSettingsTargetHostSelection(settingsProjectList, targetRepoId, target.hostId)
        : repoIdToHostSelection.get(targetRepoId)
      if (hostSelection) {
        setSettingsProjectHostSelection(hostSelection.selectionKey, hostSelection.hostId, hostSelection.setupId)
      }
    }
    if (target.pane === 'general') {
      setGeneralSubPage(resolveGeneralSubPage(target.sectionId))
    }
    if (target.pane === 'mcp-servers') {
      const serverId = target.sectionId
      const host = target.hostScope ?? settingsHostScope.target
      setMcpServerSubPage(
        serverId
          ? {
              id: serverId,
              title: translate('settings.mcpServers.serverFallbackTitle', 'MCP server'),
              host: runtimeTargetEnvironmentId(host)
            }
          : null
      )
    }
    cancelSettingsListReveal()
    consumeSettingsNavigation(target)
    // A newer navigation supersedes any focus an earlier deep link is still waiting to give.
    cancelPendingSettingsTargetFocus({ pendingFocusTargetRef, pendingFocusWatchRef })
    pendingNavSectionRef.current = paneSectionId
    pendingScrollTargetRef.current =
      target.pane === 'bots' || target.pane === 'mcp-servers'
        ? paneSectionId
        : (target.sectionId ?? paneSectionId)
    if (target.focusFirstControl && target.sectionId) {
      holdSettingsTargetFocusRequest(
        { pendingFocusTargetRef, pendingFocusWatchRef },
        target.sectionId
      )
    }
    setHighlightedSettingsTarget(
      target.pane === 'developer-permissions' && target.sectionId ? { id: target.sectionId } : null
    )

    if (target.pane === 'appearance') {
      const accordion = resolveAppearanceAccordionDeepLink(target.sectionId)
      if (accordion) {
        useAppStore.getState().setAppearanceAccordionDeepLink(accordion)
      }
    }
    if (target.intent === 'add-quick-command') {
      setQuickCommandAddIntentSignal((signal) => signal + 1)
    } else if (target.intent === 'add-ssh-host') {
      setSshHostAddIntentSignal((signal) => signal + 1)
    } else if (target.intent === 'add-remote-orca-server') {
      setRemoteServerAddIntentSignal((signal) => signal + 1)
    }
    setActiveSectionId?.(paneSectionId)
    setSettingsSearchQuery?.('')
    setMountedSectionIds((previous) => {
      if (previous.has(paneSectionId)) {
        return previous
      }
      return new Set(previous).add(paneSectionId)
    })
    // Pending refs cannot rerun scrolling; trigger a render even if visible sections stay unchanged.
    setPendingNavRequestTick((tick) => tick + 1)
    clearSettingsTarget()
  }, [
    activeSectionId,
    clearSettingsTarget,
    closeSettingsPageWithPromptGuard,
    pendingNavSectionRef,
    pendingScrollTargetRef,
    pendingFocusTargetRef,
    pendingFocusWatchRef,
    repoIdToHostSelection,
    repoIdToRepresentative,
    setHighlightedSettingsTarget,
    setMountedSectionIds,
    setPendingNavRequestTick,
    setQuickCommandAddIntentSignal,
    setRemoteServerAddIntentSignal,
    consumeSettingsNavigation,
    setActiveSectionId,
    setGeneralSubPage,
    setMcpServerSubPage,
    setSettingsSearchQuery,
    settingsHostScope.target,
    setSettingsProjectHostSelection,
    setSshHostAddIntentSignal,
    settings,
    settingsProjectList,
    settingsNavigationTarget
  ])
}
