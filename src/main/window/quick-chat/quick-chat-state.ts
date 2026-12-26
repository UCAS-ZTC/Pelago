// Stateful session & appearance store for Global Floating Quick Chat ("Ask Chief").
import { nativeTheme } from 'electron'
import type { NativeSettingsProjection } from '../../core-desktop/native-settings-projection'
import {
  DEFAULT_QUICK_CHAT_SHORTCUT,
  type ForegroundWindowContext,
  type QuickChatMainSyncPayload,
  type QuickChatMessage,
  type QuickChatShortcutStatus,
  type QuickChatStateSnapshot,
  type QuickChatTargetSummary,
  type WindowSurfaceAppearance
} from '../../../shared/window-surfaces/quick-chat-types'
import { getQuickChatWindow } from './quick-chat-window'

export const MAX_QUICK_CHAT_MESSAGES = 40
export const MAX_QUICK_CHAT_CHARS = 8000

const DEFAULT_TARGET: QuickChatTargetSummary = {
  kind: 'direct-fallback',
  botId: null,
  hostId: null,
  name: 'Pelago Direct'
}

export class QuickChatSessionState {
  target: QuickChatTargetSummary = { ...DEFAULT_TARGET }
  activeContext: ForegroundWindowContext | null = null
  messages: QuickChatMessage[] = []
  private messageSeq = 0

  reset(): void {
    this.target = { ...DEFAULT_TARGET }
    this.activeContext = null
    this.messages = []
    this.messageSeq = 0
  }

  appendUserMessage(text: string, contextChip: ForegroundWindowContext | null): QuickChatMessage {
    this.messageSeq += 1
    const msg: QuickChatMessage = {
      id: `qc-${this.messageSeq}`,
      role: 'user',
      text,
      createdAt: Date.now(),
      pending: true,
      contextChip
    }
    this.messages = [...this.messages.slice(-(MAX_QUICK_CHAT_MESSAGES - 1)), msg]
    return msg
  }

  applyMainSync(payload: QuickChatMainSyncPayload): void {
    if (payload?.target) {
      this.target = { ...payload.target }
    }
    const reply = payload?.reply
    if (reply && typeof reply.text === 'string' && reply.text.trim()) {
      this.messages = this.messages.map((msg) =>
        reply.inReplyToId && msg.id === reply.inReplyToId ? { ...msg, pending: false } : msg
      )
      this.messageSeq += 1
      this.messages = [
        ...this.messages.slice(-(MAX_QUICK_CHAT_MESSAGES - 1)),
        {
          id: `qc-${this.messageSeq}`,
          role: reply.role ?? 'assistant',
          text: reply.text.trim().slice(0, MAX_QUICK_CHAT_CHARS),
          createdAt: Date.now()
        }
      ]
    }
  }

  buildSnapshot(
    nativeSettings: NativeSettingsProjection | null,
    shortcutStatus: QuickChatShortcutStatus | null
  ): QuickChatStateSnapshot {
    const settings = nativeSettings?.getSettings()
    const status = shortcutStatus ?? {
      enabled: settings?.quickChatEnabled !== false,
      shortcut: settings?.quickChatShortcut || DEFAULT_QUICK_CHAT_SHORTCUT,
      registered: false
    }
    const win = getQuickChatWindow()
    return {
      visible: Boolean(win && win.isVisible()),
      enabled: settings?.quickChatEnabled !== false,
      shortcut: status.shortcut,
      shortcutRegistered: status.registered,
      foregroundContextEnabled: settings?.quickChatForegroundContextEnabled === true,
      activeContext: this.activeContext,
      target: { ...this.target },
      messages: [...this.messages],
      appearance: buildQuickChatAppearance(nativeSettings)
    }
  }
}

export function buildQuickChatAppearance(
  nativeSettings: NativeSettingsProjection | null
): WindowSurfaceAppearance {
  const settings = nativeSettings?.getSettings()
  const rawTheme = settings?.theme
  const theme = rawTheme === 'light' || rawTheme === 'dark' ? rawTheme : 'system'
  const palette = settings?.appearanceBuiltInPalette === 'classic' ? 'classic' : 'nebula-aura'
  return {
    theme,
    shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
    palette,
    uiLanguage: typeof settings?.uiLanguage === 'string' ? settings.uiLanguage : 'system',
    reduceVisualEffects: settings?.reduceVisualEffects === true
  }
}
