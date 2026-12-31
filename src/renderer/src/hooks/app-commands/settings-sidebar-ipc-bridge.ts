import { canShowRightSidebarForState } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import { selectWorktreeCreationSurfaceShown } from '@/lib/workspace/creation/worktree-creation-surface'
import { tryFocusActiveBrowserAddressBar } from '@/components/browser-pane/assemble-chrome/address-bar/focus-active-browser-address-bar'
import { runBuiltInOrReplacement } from '@/lib/plugins/commands/plugin-command-replacements'
import { showTerminalShortcutCaptureNotification } from '@/lib/notifications/terminal-shortcut-capture-notification'
import { TOGGLE_FLOATING_TERMINAL_EVENT } from '@/components/floating-terminal/workspace/floating-workspace-open-intent'
import { subscribeToUnpairedDeviceAuthNotification } from '../../components/mobile/pairing/unpaired-device-auth-notification'
import { subscribeToDesktopPairingNotifications } from '../../components/mobile/pairing/desktop-pairing-notification-subscription'
import { showDesktopPairingNotificationToast } from '../../components/mobile/pairing/DesktopPairingNotificationToast'
import { translate } from '@/i18n/i18n'
import { toast } from 'sonner'
import { useAppStore } from '../../store/index'
import { runPelagoIdeSidebarCommand } from '@/pelago-shell/pelago-ide-sidebar-commands'
import { runLeftSidebarToggle } from '../../components/app-rail/app-rail-navigation'
import { openPluginInstallLink } from '../../store/plugins/navigation/plugin-preview-request'
import { openPelagoWelcomeWizard } from '../../components/ztc-dashboard/pelago-onboarding-preferences'

function getShortcutPlatform(): NodeJS.Platform {
  if (navigator.userAgent.includes('Mac')) {
    return 'darwin'
  }
  if (navigator.userAgent.includes('Windows')) {
    return 'win32'
  }
  return 'linux'
}

export function registerSettingsAndSidebarIpcBridge(unsubs: (() => void)[]): void {
  unsubs.push(
    window.api.ui.onOpenSettings(() => {
      useAppStore.getState().openSettingsPage()
    })
  )

  const unsubscribeOpenSkillShare = window.api.ui.onOpenSkillShare?.((shareId) => {
    useAppStore.getState().openSkillShare(shareId)
  })
  if (unsubscribeOpenSkillShare) {
    unsubs.push(unsubscribeOpenSkillShare)
  }

  // Why: a tray "Settings…" click can fire before this attaches; consume any queued intent (?. guards stale preload).
  void window.api.ui
    .consumePendingOpenSettings?.()
    .then((open) => {
      if (open) {
        useAppStore.getState().openSettingsPage()
      }
    })
    .catch(() => {})

  const pendingSkillShare = window.api.ui.consumePendingSkillShare?.()
  if (pendingSkillShare && typeof pendingSkillShare.then === 'function') {
    void pendingSkillShare
      .then((shareId) => {
        if (shareId) {
          useAppStore.getState().openSkillShare(shareId)
        }
      })
      .catch(() => {})
  }

  let disposed = false
  let pendingPluginLinkUnsub: (() => void) | null = null
  unsubs.push(() => {
    disposed = true
    pendingPluginLinkUnsub?.()
    pendingPluginLinkUnsub = null
  })

  const deliverPluginInstallLink = (link: string): void => {
    if (useAppStore.getState().settings?.pelagoCloudCompatEnabled !== true) {
      toast.info(
        translate('pelago.deepLink.cloudCompatRequiredTitle', 'Cloud Compatibility is off'),
        {
          id: 'pelago-plugin-deep-link-blocked',
          description: translate(
            'pelago.deepLink.pluginLinkBlocked',
            'Enable Cloud Compatibility in Settings → Advanced to open plugin install links.'
          ),
          action: {
            label: translate('pelago.deepLink.openAdvancedAction', 'Open Advanced Settings'),
            onClick: () => {
              const store = useAppStore.getState()
              store.openSettingsTarget({ pane: 'advanced', repoId: null })
              store.openSettingsPage()
            }
          }
        }
      )
      return
    }
    openPluginInstallLink(link)
  }
  const handlePluginInstallLink = (link: string): void => {
    if (disposed) {
      return
    }
    if (useAppStore.getState().settings !== null) {
      deliverPluginInstallLink(link)
      return
    }
    // Cold-start deep links can resolve before fetchSettings hydrates; wait for settings instead of false-blocking.
    pendingPluginLinkUnsub?.()
    pendingPluginLinkUnsub = useAppStore.subscribe((state) => {
      if (disposed || state.settings === null) {
        return
      }
      pendingPluginLinkUnsub?.()
      pendingPluginLinkUnsub = null
      deliverPluginInstallLink(link)
    })
  }
  unsubs.push(window.api.ui.onOpenPluginInstallLink?.(handlePluginInstallLink) ?? (() => {}))
  const pendingPluginLink = window.api.ui.consumePendingPluginInstallLink?.()
  if (pendingPluginLink && typeof pendingPluginLink.then === 'function') {
    void pendingPluginLink
      .then((link) => {
        if (link) {
          handlePluginInstallLink(link)
        }
      })
      .catch(() => {})
  }

  unsubs.push(
    window.api.ui.onOpenSetupGuide?.(() => {
      openPelagoWelcomeWizard(1)
    }) ?? (() => {})
  )

  // Lost-registry auth loops need a visible remedy on either end; main throttles this notice once per session.
  unsubs.push(
    subscribeToUnpairedDeviceAuthNotification(window.api.mobile, () => {
      toast.warning(
        translate(
          'auto.hooks.useIpcEvents.ef223fbb6b',
          'A device tried to connect but is not paired'
        ),
        {
          id: 'unpaired-device-auth-failure',
          description: translate(
            'auto.hooks.useIpcEvents.11992d0337',
            'If this was your phone or another Orca client, re-pair it from Settings → Mobile.'
          ),
          // Why: main emits this recovery path once per session, so it must remain visible until acted on or dismissed.
          duration: Infinity,
          action: {
            label: translate('auto.hooks.useIpcEvents.6573cfe955', 'Open Mobile Settings'),
            onClick: () => {
              const store = useAppStore.getState()
              store.openSettingsTarget({ pane: 'mobile', repoId: null })
              store.openSettingsPage()
            }
          }
        }
      )
    })
  )

  unsubs.push(
    subscribeToDesktopPairingNotifications(window.api.mobile, (notification) => {
      const store = useAppStore.getState()
      showDesktopPairingNotificationToast(notification, {
        openSettingsPage: store.openSettingsPage,
        openSettingsTarget: store.openSettingsTarget,
        revokeDevice: window.api.mobile.revokeDevice,
        revokeRuntimeAccess: window.api.mobile.revokeRuntimeAccess
      })
    })
  )

  unsubs.push(
    window.api.ui.onOpenFeatureTour(() => {
      openPelagoWelcomeWizard(1)
    })
  )

  // Why: View > Appearance toggles settings in main and broadcasts; merge into the store for an immediate re-render.
  unsubs.push(
    window.api.settings.onChanged((updates) => {
      const store = useAppStore.getState()
      if (!store.settings) {
        return
      }
      const { worktreeVisibilityDefaults, ...activeOwnerUpdates } = updates
      const settingsUpdates = store.settings.activeRuntimeEnvironmentId
        ? activeOwnerUpdates
        : updates
      useAppStore.setState({
        settings: {
          ...store.settings,
          ...settingsUpdates,
          notifications: {
            ...store.settings.notifications,
            ...updates.notifications
          }
        },
        ...(worktreeVisibilityDefaults
          ? {
              worktreeVisibilityDefaultsByHost: {
                ...store.worktreeVisibilityDefaultsByHost,
                local: worktreeVisibilityDefaults
              }
            }
          : {})
      })
      if ('worktreeVisibilityDefaults' in updates) {
        void store.fetchAllWorktrees({ visibilityOwnerHostId: 'local' })
      }
    })
  )

  // Why: UI view-state is shared with mobile via ui.set; re-hydrate so mobile changes reflect live in the desktop sidebar.
  unsubs.push(
    window.api.ui.onStateChanged((ui) => {
      useAppStore.getState().hydratePersistedUI(ui, 'sync')
    })
  )

  if (window.api.keybindings) {
    unsubs.push(
      window.api.keybindings.onChanged((snapshot) => {
        useAppStore.getState().setKeybindingSnapshot(snapshot)
      })
    )
  }

  unsubs.push(
    window.api.ui.onToggleLeftSidebar(() => {
      runBuiltInOrReplacement('sidebar.left.toggle', () => {
        runLeftSidebarToggle(useAppStore, () => useAppStore.getState().toggleSidebar())
      })
    })
  )

  unsubs.push(
    window.api.ui.onToggleRightSidebar((options) => {
      const store = useAppStore.getState()
      if (options?.preferBrowserAddressBar && tryFocusActiveBrowserAddressBar(store)) {
        return
      }
      if (
        !canShowRightSidebarForState({
          activeView: store.activeView,
          hasActiveWorktree: store.activeWorktreeId !== null,
          creationLayoutActive: selectWorktreeCreationSurfaceShown(store),
          rightSidebarOpen: store.rightSidebarOpen,
          rightSidebarTab: store.rightSidebarTab
        })
      ) {
        return
      }
      runBuiltInOrReplacement('sidebar.right.toggle', () => {
        if (runPelagoIdeSidebarCommand('right', store.activeWorktreeId)) {
          return
        }
        store.toggleRightSidebar()
      })
    })
  )

  unsubs.push(
    window.api.ui.onToggleWorktreePalette((options) => {
      const store = useAppStore.getState()
      if (store.activeModal === 'worktree-palette') {
        if (!options?.openOnly) {
          store.closeModal()
        }
        return
      }
      store.openModal('worktree-palette')
    })
  )

  unsubs.push(
    window.api.ui.onToggleFloatingTerminal(() => {
      window.dispatchEvent(new CustomEvent(TOGGLE_FLOATING_TERMINAL_EVENT))
    })
  )

  if (window.api.ui.onTerminalShortcutCaptured) {
    unsubs.push(
      window.api.ui.onTerminalShortcutCaptured(({ actionId }) => {
        showTerminalShortcutCaptureNotification({
          actionId,
          platform: getShortcutPlatform(),
          keybindings: useAppStore.getState().keybindings
        })
      })
    )
  }
}
