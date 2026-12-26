// Cross-platform globalShortcut registration for Global Floating Quick Chat ("Ask Chief").
// Safely avoids clobbering already-registered conflicts and always unregisters cleanly on quit.
import { globalShortcut } from 'electron'
import {
  DEFAULT_QUICK_CHAT_SHORTCUT,
  type QuickChatShortcutStatus
} from '../../../shared/window-surfaces/quick-chat-types'

const ACCELERATOR_ALLOWED_RE = /^[A-Za-z0-9+]+$/
const RESERVED_MODIFIER_RE =
  /^(?:CommandOrControl|CmdOrCtrl|Command|Cmd|Control|Ctrl|Alt|Option|AltGr|Shift|Super|Meta)$/i

export type GlobalShortcutAdapter = {
  isRegistered: (accelerator: string) => boolean
  register: (accelerator: string, callback: () => void) => boolean
  unregister: (accelerator: string) => void
}

export function normalizeQuickChatShortcut(raw: string | undefined | null): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  if (!trimmed || trimmed.length > 64 || !ACCELERATOR_ALLOWED_RE.test(trimmed)) {
    return DEFAULT_QUICK_CHAT_SHORTCUT
  }
  const parts = trimmed.split('+').filter(Boolean)
  if (parts.length < 2) {
    return DEFAULT_QUICK_CHAT_SHORTCUT
  }
  const key = parts.at(-1)
  const modifiers = parts.slice(0, -1)
  if (!key || RESERVED_MODIFIER_RE.test(key)) {
    return DEFAULT_QUICK_CHAT_SHORTCUT
  }
  if (!modifiers.every((mod) => RESERVED_MODIFIER_RE.test(mod))) {
    return DEFAULT_QUICK_CHAT_SHORTCUT
  }
  return parts.join('+')
}

export class QuickChatShortcutManager {
  private readonly adapter: GlobalShortcutAdapter
  private readonly onTrigger: () => void
  private activeAccelerator: string | null = null
  private lastStatus: QuickChatShortcutStatus = {
    enabled: true,
    shortcut: DEFAULT_QUICK_CHAT_SHORTCUT,
    registered: false
  }

  constructor(onTrigger: () => void, adapter: GlobalShortcutAdapter = globalShortcut) {
    this.onTrigger = onTrigger
    this.adapter = adapter
  }

  getStatus(): QuickChatShortcutStatus {
    return { ...this.lastStatus }
  }

  sync(options: { enabled: boolean; shortcut?: string | null }): QuickChatShortcutStatus {
    const normalized = normalizeQuickChatShortcut(options.shortcut)
    if (!options.enabled) {
      this.unregister()
      this.lastStatus = {
        enabled: false,
        shortcut: normalized,
        registered: false
      }
      return this.getStatus()
    }

    if (this.activeAccelerator === normalized && this.adapter.isRegistered(normalized)) {
      this.lastStatus = {
        enabled: true,
        shortcut: normalized,
        registered: true
      }
      return this.getStatus()
    }

    this.unregister()

    // Refuse to clobber an accelerator already claimed by another subsystem.
    if (this.adapter.isRegistered(normalized)) {
      this.lastStatus = {
        enabled: true,
        shortcut: normalized,
        registered: false,
        conflictReason: 'already-registered'
      }
      return this.getStatus()
    }

    let ok = false
    try {
      ok = this.adapter.register(normalized, this.onTrigger)
    } catch {
      ok = false
    }

    if (ok) {
      this.activeAccelerator = normalized
      this.lastStatus = {
        enabled: true,
        shortcut: normalized,
        registered: true
      }
    } else {
      this.activeAccelerator = null
      this.lastStatus = {
        enabled: true,
        shortcut: normalized,
        registered: false,
        conflictReason: 'registration-failed'
      }
    }
    return this.getStatus()
  }

  unregister(): void {
    const acc = this.activeAccelerator
    this.activeAccelerator = null
    if (!acc) {
      return
    }
    try {
      this.adapter.unregister(acc)
    } catch {
      // Ignore teardown errors when Electron is already exiting.
    }
    this.lastStatus = {
      ...this.lastStatus,
      registered: false
    }
  }
}
