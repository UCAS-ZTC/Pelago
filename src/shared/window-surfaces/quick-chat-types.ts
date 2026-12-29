// Electron-free shared contracts for Global Floating Quick Chat ("Ask Chief").
import type { PelagoKeptSecretKind } from '../ztc-bots/pelago-company-tool'

export const DEFAULT_QUICK_CHAT_SHORTCUT = 'CommandOrControl+Shift+Space'

export type QuickChatGlobalSettings = {
  /** Enables the cross-platform global Quick Chat ("Ask Chief") shortcut & floating window. */
  quickChatEnabled?: boolean
  /** Electron global shortcut accelerator for toggling Quick Chat. */
  quickChatShortcut?: string
  /**
   * Privacy-first opt-in toggle (disabled by default): when true, Quick Chat captures ONLY
   * the active foreground window title & app name as a removable chip (never screen recording).
   */
  quickChatForegroundContextEnabled?: boolean
  /** Enables non-stealing Picture-in-Picture agent monitors during browser/desktop automation. */
  pipMonitorEnabled?: boolean
}

export type ForegroundWindowContext = {
  appName: string
  windowTitle: string
  capturedAt: number
}

export type QuickChatTargetKind = 'chief' | 'direct-fallback' | 'none'

export type QuickChatTargetSummary = {
  kind: QuickChatTargetKind
  botId: string | null
  hostId: string | null
  name: string
  subtitle?: string
}

export type QuickChatMessageRole = 'user' | 'assistant' | 'system'

export type QuickChatMessage = {
  id: string
  role: QuickChatMessageRole
  text: string
  createdAt: number
  pending?: boolean
  contextChip?: ForegroundWindowContext | null
}

export type WindowSurfaceAppearance = {
  theme: 'light' | 'dark' | 'system'
  shouldUseDarkColors: boolean
  palette: 'nebula-aura' | 'classic'
  uiLanguage: string
  reduceVisualEffects: boolean
}

export type QuickChatStateSnapshot = {
  visible: boolean
  enabled: boolean
  shortcut: string
  shortcutRegistered: boolean
  foregroundContextEnabled: boolean
  activeContext: ForegroundWindowContext | null
  target: QuickChatTargetSummary
  messages: QuickChatMessage[]
  appearance: WindowSurfaceAppearance
}

export type QuickChatSendPayload = {
  text: string
  includeContext?: boolean
  context?: ForegroundWindowContext | null
}

export type QuickChatKeepSecretsPayload = {
  secrets: { kind: PelagoKeptSecretKind; value: string }[]
  hosts: string[]
}

export type QuickChatKeepSecretsResult = {
  available: boolean
  refs: string[]
}

export type QuickChatDropKeptSecretsPayload = {
  refs: string[]
}

export type QuickChatDispatchToMainPayload = {
  messageId: string
  text: string
  target: QuickChatTargetSummary
  contextChip: ForegroundWindowContext | null
}

export type QuickChatExpandPayload = {
  botId: string | null
  hostId: string | null
  targetKind: QuickChatTargetKind
  draft: string
  messages: QuickChatMessage[]
}

export type QuickChatMainSyncPayload = {
  target?: QuickChatTargetSummary
  reply?: {
    inReplyToId?: string
    text: string
    role?: 'assistant' | 'system'
  }
}

export type QuickChatShortcutStatus = {
  enabled: boolean
  shortcut: string
  registered: boolean
  conflictReason?: string
}

export const QUICK_CHAT_CHANNELS = {
  // Main-window control channels ('main-only')
  toggle: 'quickChat:toggle',
  open: 'quickChat:open',
  hide: 'quickChat:hide',
  syncFromMain: 'quickChat:syncFromMain',
  getShortcutStatus: 'quickChat:getShortcutStatus',
  // Quick-Chat-window minimal least-privilege channels
  getState: 'quickChat:getState',
  send: 'quickChat:send',
  setContextOptIn: 'quickChat:setContextOptIn',
  dismissContext: 'quickChat:dismissContext',
  keepSecrets: 'quickChat:keepSecrets',
  dropKeptSecrets: 'quickChat:dropKeptSecrets',
  expand: 'quickChat:expand',
  close: 'quickChat:close',
  // Push events
  stateChanged: 'quickChat:stateChanged',
  dispatchToMain: 'quickChat:dispatchToMain',
  expandInMain: 'quickChat:expandInMain'
} as const
