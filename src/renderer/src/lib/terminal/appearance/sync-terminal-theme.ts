import type { ITheme } from '@xterm/xterm'
import type { PaneManager } from '@/lib/pane-manager/pane-manager'
import { getTheme } from './terminal-themes-data'

const lastSyncedThemeKeyByTerminal = new WeakMap<object, string>()
const lastBackgroundByManager = new WeakMap<object, string>()

export function resolveSyncNebulaTerminalTheme(mode: 'light' | 'dark'): ITheme {
  const name = mode === 'dark' ? 'Nebula Aura Violet' : 'Nebula Aura Light'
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
