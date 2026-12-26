import type { ProviderAccountOrder } from '../agent-accounts/provider-account-order'
import type { WorkspaceChatHistorySettings } from './workspace-chat-history-settings'
import type { AntigravityChatAuthSettings } from '../agent-accounts/antigravity/antigravity-chat-auth-config'
import type { EmulatorOpeningSettings } from '../emulator/emulator-opening-preferences'
import type { BrowserExtensionGlobalSettings } from '../browser/extensions/browser-extension-settings'
import type { ClaudeAgentViewSettings } from '../agent-hook-listener/providers/claude/view/claude-agent-view'
import type { WorktreeCardDisplaySettings } from '../worktree/card-display-settings-types'
import type { BrowserLinkOpeningSettings } from '../browser/navigation/browser-link-opening-settings'
import type { BrowserPasswordsGlobalSettings } from '../browser/passwords/browser-passwords-types'
import type { BrowserMemorySaverGlobalSettings } from '../browser/guest-lifecycle/browser-memory-saver'
import type { BrowserUseGlobalSettings } from '../browser/browser-use-settings'
import type { PerfNoticeGlobalSettings } from '../perf-notices/perf-notice-settings'
import type { ClaudeAccountSwitchSettings } from '../agent-accounts/claude/claude-account-switch-settings'
import type { AntigravityAccountSwitchSettings } from '../agent-accounts/antigravity/antigravity-account-switch-settings'
import type { NativeChatGlobalSettings } from '../native-chat/settings/native-chat-appearance-settings'
import type { NativeChatIdleStopSettings } from '../native-chat/settings/native-chat-idle-stop'
import type { SharedCodexServersSettings } from '../native-chat/settings/native-chat-shared-codex-servers'
import type { NativeChatUsageLimitAutoContinueSettings } from '../native-chat/settings/native-chat-usage-limit-auto-continue'
import type { EditorTypographySettings } from '../editor/appearance/editor-typography-settings-types'
import type { PluginAppearanceSettings } from '../plugins/appearance/plugin-appearance-settings-types'
import type { PluginFileTypeSuggestionSettings } from '../plugins/contributions/plugin-file-type'
import type { PluginUpdatePolicySettings } from '../plugins/catalog/plugin-update-policy'
import type { PluginSystemSettings } from '../plugins/plugin-system-settings'
import type { TerminalBoldBrightSettings } from '../terminal/appearance/terminal-bold-bright-settings'
import type { TerminalScrollSettings } from '../terminal/appearance/terminal-scroll-settings'
import type { WorktreeDeletionPreferences } from '../worktree/removal/worktree-deletion-preferences'
import type { AgentPermissionGlobalSettings } from '../agent-launch/permissions/tui-agent-permission-choice'
import type { TerminalColorOverrideGlobalSettings } from '../terminal-themes/terminal-color-overrides'
import type { BotsGlobalSettings } from '../bots-global-settings'
import type { WindowMaterialSettings } from '../app-lifecycle/windows/window-material'
import type { EditorSaveSettings } from '../editor/saving/editor-save-settings'
import type { NestedWorkerDepthSettings } from '../orchestration/workers/nested-worker-depth'
import type { SshRemoteControlSettings } from '../remote-runtime/ssh/ssh-remote-control-settings'
import type { AgentWorkspaceTrustSettings } from '../agent-launch/permissions/agent-workspace-trust-decision'
import type { KeybindingGlobalSettings } from '../keybindings/global-settings'
import type { FloatingWorkspaceRolloutSettings } from './floating-workspace-settings-types'
import type { WorkspaceCleanupPolicySettings } from '../workspace-cleanup/workspace-cleanup-policy'
import type { PRAutoRefreshSettings } from '../source-control/hosted-review/review-refresh-policy'
import type { GiteaGlobalSettings } from '../source-control/gitea-settings'
import type { ManagedAccountNameSettings } from '../agent-accounts/managed-account-display-names'
import type { NewTabMenuSettings } from '../new-tab-menu/new-tab-menu-layout'
import type { UiLanguageSettings } from '../i18n/ui-language-settings'
import type { QuickChatGlobalSettings } from '../window-surfaces/quick-chat-types'
import type { ChatDeleteSettings } from '../agent-session/chat-deletion/orca-chat-delete'
import type { UpdateGlobalSettings } from '../updater/automatic-update-mode'
import type { TuiAgent } from '../agent-launch/catalog/tui-agent'
import type { ModelFabricSelectionRef } from '../model-fabric/model-fabric-identifiers'

type DesktopWindowSettings = {
  /** Windows-only: close (X) hides to tray instead of quitting; the tray icon is always present regardless. */
  minimizeToTrayOnClose?: boolean
  /** macOS: toggles the additive menu-bar entry (Orca survives last-window close); doesn't change Dock behavior. */
  showMenuBarIcon?: boolean
  /** Linux: disables titlebar dragging and keeps only the close button. */
  linuxTilingWindowMode?: boolean
}

/** Settings groups owned by their feature modules and composed into GlobalSettings. */
export type GlobalSettingsBase = AntigravityChatAuthSettings &
  UpdateGlobalSettings &
  WorkspaceChatHistorySettings &
  EmulatorOpeningSettings &
  SshRemoteControlSettings &
  ClaudeAgentViewSettings &
  NativeChatGlobalSettings &
  NativeChatIdleStopSettings &
  SharedCodexServersSettings &
  NativeChatUsageLimitAutoContinueSettings &
  WorktreeDeletionPreferences &
  WorktreeCardDisplaySettings &
  ClaudeAccountSwitchSettings &
  AntigravityAccountSwitchSettings &
  AgentPermissionGlobalSettings &
  BrowserLinkOpeningSettings &
  BrowserExtensionGlobalSettings &
  PluginAppearanceSettings &
  EditorTypographySettings &
  PluginFileTypeSuggestionSettings &
  PluginUpdatePolicySettings &
  PluginSystemSettings &
  TerminalScrollSettings &
  TerminalBoldBrightSettings &
  TerminalColorOverrideGlobalSettings &
  WindowMaterialSettings &
  DesktopWindowSettings &
  EditorSaveSettings &
  BotsGlobalSettings &
  BrowserPasswordsGlobalSettings &
  BrowserMemorySaverGlobalSettings &
  BrowserUseGlobalSettings &
  PerfNoticeGlobalSettings &
  NestedWorkerDepthSettings &
  AgentWorkspaceTrustSettings &
  KeybindingGlobalSettings &
  WorkspaceCleanupPolicySettings &
  PRAutoRefreshSettings &
  GiteaGlobalSettings &
  ManagedAccountNameSettings &
  NewTabMenuSettings &
  UiLanguageSettings &
  QuickChatGlobalSettings &
  ChatDeleteSettings &
  FloatingWorkspaceRolloutSettings & {
    experimentalAccountSwitching?: boolean
    providerAccountOrder?: ProviderAccountOrder
    /** Tracks which Pelago welcome/onboarding guide version the user has already seen. */
    pelagoOnboardingSeenVersion?: string
    /** Opt-in switch for legacy cloud relay, connector, push, and marketplace network compatibility; off by default. */
    pelagoCloudCompatEnabled?: boolean
    /** Opt-in external IDE/CLI engines shown in pickers and menus; empty by default so Model Fabric stays clean. */
    pelagoEnabledExternalAgents?: TuiAgent[]
    /** Optional global default Model Fabric provider model or route group used by Pelago Direct. */
    pelagoDefaultModelFabric?: ModelFabricSelectionRef | null
    /** Built-in surface palette when no plugin app theme is active; default is Nebula Aura. */
    appearanceBuiltInPalette?: 'nebula-aura' | 'classic'
    /** One-shot migration guard for upgrading legacy Ghostty/Tango + divider defaults to Nebula Aura. */
    terminalNebulaAuraDefaultsMigrated?: boolean
  }
