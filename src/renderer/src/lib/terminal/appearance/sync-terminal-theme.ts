import type { ITheme } from '@xterm/xterm'
import type { PaneManager } from '@/lib/pane-manager/pane-manager'
import {
  DEFAULT_TERMINAL_THEME_DARK,
  DEFAULT_TERMINAL_THEME_LIGHT
} from '../../../../../shared/terminal-themes/terminal-theme-defaults'
import { getTheme } from './terminal-themes-data'

const lastSyncedThemeKeyByTerminal = new WeakMap<object, string>()
const lastBackgroundByManager = new WeakMap<object, string>()

export function resolveInitialDocumentTerminalMode(): 'light' | 'dark' {
  if (typeof document !== 'undefined') {
    if (document.documentElement.classList.contains('light')) {
      return 'light'
    }
    if (document.documentElement.classList.contains('dark')) {
      return 'dark'
    }
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return 'dark'
}

export function resolveSyncNebulaTerminalTheme(mode: 'light' | 'dark'): ITheme {
  const name = mode === 'dark' ? DEFAULT_TERMINAL_THEME_DARK : DEFAULT_TERMINAL_THEME_LIGHT
  return (
    getTheme(name) ?? {
      background: mode === 'dark' ? '#171320' : '#f2f1f8',
      foreground: mode === 'dark' ? '#e8e4f0' : '#2e2d3a',
      cursor: mode === 'dark' ? '#e8e4f0' : '#2e2d3a',
      cursorAccent: mode === 'dark' ? '#171320' : '#f2f1f8'
    }
  )
}

export function syncTerminalManagerTheme(
  manager: PaneManager,
  theme: ITheme,
  rootBackground?: string
): void {
  const signature = JSON.stringify(theme)
  const nextBg = rootBackground ?? theme.background ?? ''
  const prevBg = lastBackgroundByManager.get(manager)
  const backgroundChanged = prevBg !== undefined && prevBg !== nextBg
  if (nextBg) {
    lastBackgroundByManager.set(manager, nextBg)
  }

  let anyUpdated = false
  manager.forEachInternalPane((pane) => {
    const currentBg = pane.terminal.options.theme?.background
    if (!currentBg || lastSyncedThemeKeyByTerminal.get(pane.terminal) !== signature) {
      pane.terminal.options.theme = theme
      lastSyncedThemeKeyByTerminal.set(pane.terminal, signature)
      anyUpdated = true
    }
    return false
  })

  if (backgroundChanged) {
    manager.resetWebglTextureAtlases()
  } else if (anyUpdated) {
    manager.refreshAllPanes()
  }
}
