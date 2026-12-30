// Main-process controller & strict least-privilege IPC wiring for Global Floating Quick Chat.
import { app, ipcMain } from 'electron'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  createTrustedIpcRegistrar,
  type TrustedIpcSenderEvent
} from '../../ipc/renderer-requests/main-renderer-sender-trust'
import { getTrustedUIRendererWindow, sendToTrustedUIRenderer } from '../../ipc/ui'
import { safelyRevealWindow } from '../activation/focus-existing-window'
import { isBackgroundLaunch } from '../activation/foreground-activation-policy'
import {
  DEFAULT_QUICK_CHAT_SHORTCUT,
  QUICK_CHAT_CHANNELS,
  type ForegroundWindowContext,
  type QuickChatDispatchToMainPayload,
  type QuickChatExpandPayload,
  type QuickChatMainSyncPayload,
  type QuickChatSendPayload,
  type QuickChatShortcutStatus,
  type QuickChatStateSnapshot
} from '../../../shared/window-surfaces/quick-chat-types'
import {
  captureForegroundWindowContext,
  type ForegroundProcessRunner
} from './foreground-context-helper'
import { assertQuickChatIpcSender } from './quick-chat-ipc-trust'
import { registerQuickChatKeptSecretsHandlers } from './quick-chat-kept-secrets-ipc'
import { QuickChatShortcutManager, type GlobalShortcutAdapter } from './quick-chat-shortcut'
import { MAX_QUICK_CHAT_CHARS, QuickChatSessionState } from './quick-chat-state'
import {
  disposeQuickChatWindow,
  getQuickChatWindow,
  hideQuickChatWindow,
  showQuickChatWindowNearCursor
} from './quick-chat-window'

const MAX_CONTEXT_APP_CHARS = 80
const MAX_CONTEXT_TITLE_CHARS = 160
// Strip Unicode control characters (including CR/LF/NUL/TAB) so renderer-supplied context cannot spoof prompt framing.
const CONTROL_CHARS_RE = /\p{Cc}+/gu
const SELF_APP_RE = /^(?:pelago|orca)(?:\.exe)?$/i

export function sanitizeQuickChatContext(raw: unknown): ForegroundWindowContext | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const candidate = raw as Record<string, unknown>
  if (typeof candidate.appName !== 'string') {
    return null
  }
  const appName = candidate.appName
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CONTEXT_APP_CHARS)
  if (!appName || SELF_APP_RE.test(appName)) {
    return null
  }
  const rawTitle = typeof candidate.windowTitle === 'string' ? candidate.windowTitle : ''
  const windowTitle = rawTitle
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CONTEXT_TITLE_CHARS)
  const capturedAt =
    typeof candidate.capturedAt === 'number' &&
    Number.isFinite(candidate.capturedAt) &&
    candidate.capturedAt > 0
      ? candidate.capturedAt
      : Date.now()
  return { appName, windowTitle, capturedAt }
}

const sessionState = new QuickChatSessionState()
let shortcutManager: QuickChatShortcutManager | null = null
let activeSettings: NativeSettingsProjection | null = null
let updateSettingsHandler: ((updates: Partial<GlobalSettings>) => void) | null = null
let unsubscribeSettings: (() => void) | null = null
let foregroundRunnerOverride: ForegroundProcessRunner | undefined

export function buildQuickChatSnapshot(
  nativeSettings: NativeSettingsProjection | null = activeSettings
): QuickChatStateSnapshot {
  return sessionState.buildSnapshot(nativeSettings, shortcutManager?.getStatus() ?? null)
}

function pushSnapshotToQuickChat(
  nativeSettings: NativeSettingsProjection | null = activeSettings
): void {
  const win = getQuickChatWindow()
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send(QUICK_CHAT_CHANNELS.stateChanged, buildQuickChatSnapshot(nativeSettings))
  }
}

async function openQuickChatInternal(nativeSettings: NativeSettingsProjection): Promise<void> {
  const settings = nativeSettings.getSettings()
  if (settings.quickChatEnabled === false) {
    return
  }
  // Capture active foreground context BEFORE showing Quick Chat so the previous app is still focused.
  sessionState.activeContext =
    settings.quickChatForegroundContextEnabled === true
      ? await captureForegroundWindowContext({ enabled: true, runner: foregroundRunnerOverride })
      : null
  showQuickChatWindowNearCursor(nativeSettings, () => pushSnapshotToQuickChat(nativeSettings))
  pushSnapshotToQuickChat(nativeSettings)
}

export async function toggleQuickChat(
  nativeSettings: NativeSettingsProjection | null = activeSettings
): Promise<boolean> {
  if (!nativeSettings || nativeSettings.getSettings().quickChatEnabled === false) {
    return false
  }
  const win = getQuickChatWindow()
  if (win && win.isVisible()) {
    hideQuickChatWindow()
    pushSnapshotToQuickChat(nativeSettings)
    return false
  }
  await openQuickChatInternal(nativeSettings)
  return true
}

function syncShortcutFromSettings(
  nativeSettings: NativeSettingsProjection
): QuickChatShortcutStatus {
  const settings = nativeSettings.getSettings()
  if (!shortcutManager) {
    return {
      enabled: settings.quickChatEnabled !== false,
      shortcut: settings.quickChatShortcut || DEFAULT_QUICK_CHAT_SHORTCUT,
      registered: false
    }
  }
  return shortcutManager.sync({
    enabled: settings.quickChatEnabled !== false,
    shortcut: settings.quickChatShortcut
  })
}

export function registerQuickChatHandlers(
  nativeSettings: NativeSettingsProjection,
  options: {
    onUpdateSettings?: (updates: Partial<GlobalSettings>) => void
    shortcutAdapter?: GlobalShortcutAdapter
    foregroundRunner?: ForegroundProcessRunner
  } = {}
): void {
  disposeQuickChatLifecycle()
  activeSettings = nativeSettings
  updateSettingsHandler = options.onUpdateSettings ?? null
  foregroundRunnerOverride = options.foregroundRunner
  shortcutManager = new QuickChatShortcutManager(
    () => void toggleQuickChat(nativeSettings),
    options.shortcutAdapter
  )
  syncShortcutFromSettings(nativeSettings)

  unsubscribeSettings = nativeSettings.onSettingsChanged((updates, settings) => {
    if ('quickChatEnabled' in updates || 'quickChatShortcut' in updates) {
      syncShortcutFromSettings(nativeSettings)
      if (settings.quickChatEnabled === false) {
        hideQuickChatWindow()
      }
    }
    if (
      'quickChatForegroundContextEnabled' in updates &&
      !settings.quickChatForegroundContextEnabled
    ) {
      sessionState.activeContext = null
    }
    pushSnapshotToQuickChat(nativeSettings)
  })

  const trustedIpc = createTrustedIpcRegistrar(ipcMain)

  // Main-window only control channels.
  trustedIpc.handle(QUICK_CHAT_CHANNELS.toggle, 'main-only', async () =>
    toggleQuickChat(nativeSettings)
  )
  trustedIpc.handle(QUICK_CHAT_CHANNELS.open, 'main-only', async () => {
    await openQuickChatInternal(nativeSettings)
  })
  trustedIpc.handle(QUICK_CHAT_CHANNELS.hide, 'main-only', () => {
    hideQuickChatWindow()
    pushSnapshotToQuickChat(nativeSettings)
  })
  trustedIpc.handle(
    QUICK_CHAT_CHANNELS.getShortcutStatus,
    'main-only',
    () => shortcutManager?.getStatus() ?? syncShortcutFromSettings(nativeSettings)
  )
  trustedIpc.handle(
    QUICK_CHAT_CHANNELS.syncFromMain,
    'main-only',
    (_event, payload: QuickChatMainSyncPayload) => {
      sessionState.applyMainSync(payload)
      pushSnapshotToQuickChat(nativeSettings)
    }
  )

  // Quick-Chat-window minimal least-privilege channels.
  trustedIpc.handle(QUICK_CHAT_CHANNELS.getState, 'guest-explicit', (event) => {
    assertQuickChatIpcSender(event as TrustedIpcSenderEvent, QUICK_CHAT_CHANNELS.getState)
    return buildQuickChatSnapshot(nativeSettings)
  })

  trustedIpc.handle(
    QUICK_CHAT_CHANNELS.send,
    'guest-explicit',
    (event, payload: QuickChatSendPayload) => {
      assertQuickChatIpcSender(event as TrustedIpcSenderEvent, QUICK_CHAT_CHANNELS.send)
      const rawText = typeof payload?.text === 'string' ? payload.text.trim() : ''
      if (!rawText) {
        return buildQuickChatSnapshot(nativeSettings)
      }
      const text = rawText.slice(0, MAX_QUICK_CHAT_CHARS)
      const optInEnabled = nativeSettings.getSettings().quickChatForegroundContextEnabled === true
      const resolvedContext =
        payload?.context !== undefined
          ? sanitizeQuickChatContext(payload.context)
          : sanitizeQuickChatContext(sessionState.activeContext)
      const contextChip = optInEnabled && payload?.includeContext !== false ? resolvedContext : null
      const userMsg = sessionState.appendUserMessage(text, contextChip)
      const dispatchPayload: QuickChatDispatchToMainPayload = {
        messageId: userMsg.id,
        text,
        target: { ...sessionState.target },
        contextChip
      }
      sendToTrustedUIRenderer(QUICK_CHAT_CHANNELS.dispatchToMain, dispatchPayload)
      pushSnapshotToQuickChat(nativeSettings)
      return buildQuickChatSnapshot(nativeSettings)
    }
  )

  trustedIpc.handle(
    QUICK_CHAT_CHANNELS.setContextOptIn,
    'guest-explicit',
    async (event, enabled: boolean) => {
      assertQuickChatIpcSender(event as TrustedIpcSenderEvent, QUICK_CHAT_CHANNELS.setContextOptIn)
      const next = enabled === true
      updateSettingsHandler?.({ quickChatForegroundContextEnabled: next })
      sessionState.activeContext = next
        ? await captureForegroundWindowContext({ enabled: true, runner: foregroundRunnerOverride })
        : null
      pushSnapshotToQuickChat(nativeSettings)
      return buildQuickChatSnapshot(nativeSettings)
    }
  )

  trustedIpc.handle(QUICK_CHAT_CHANNELS.dismissContext, 'guest-explicit', (event) => {
    assertQuickChatIpcSender(event as TrustedIpcSenderEvent, QUICK_CHAT_CHANNELS.dismissContext)
    sessionState.activeContext = null
    pushSnapshotToQuickChat(nativeSettings)
    return buildQuickChatSnapshot(nativeSettings)
  })

  registerQuickChatKeptSecretsHandlers(trustedIpc)

  trustedIpc.handle(QUICK_CHAT_CHANNELS.expand, 'guest-explicit', (event, draft?: string) => {
    assertQuickChatIpcSender(event as TrustedIpcSenderEvent, QUICK_CHAT_CHANNELS.expand)
    hideQuickChatWindow()
    const mainWindow = getTrustedUIRendererWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      safelyRevealWindow(mainWindow)
      const expandPayload: QuickChatExpandPayload = {
        botId: sessionState.target.botId,
        hostId: sessionState.target.hostId,
        targetKind: sessionState.target.kind,
        draft: typeof draft === 'string' ? draft.slice(0, MAX_QUICK_CHAT_CHARS) : '',
        messages: [...sessionState.messages]
      }
      mainWindow.webContents.send(QUICK_CHAT_CHANNELS.expandInMain, expandPayload)
      if (!isBackgroundLaunch()) {
        try {
          app.focus({ steal: true })
        } catch {
          // Best-effort focus promotion.
        }
      }
    }
    pushSnapshotToQuickChat(nativeSettings)
  })

  trustedIpc.handle(QUICK_CHAT_CHANNELS.close, 'guest-explicit', (event) => {
    assertQuickChatIpcSender(event as TrustedIpcSenderEvent, QUICK_CHAT_CHANNELS.close)
    hideQuickChatWindow()
    pushSnapshotToQuickChat(nativeSettings)
  })
}

export function disposeQuickChatLifecycle(): void {
  unsubscribeSettings?.()
  unsubscribeSettings = null
  shortcutManager?.unregister()
  shortcutManager = null
  disposeQuickChatWindow()
  activeSettings = null
  updateSettingsHandler = null
  sessionState.reset()
}
