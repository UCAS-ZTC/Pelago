// Lightweight portal target registry allowing PelagoQuotaDock to dock seamlessly inside the expanded left sidebar footer (0px wasted bottom bar).
import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store/index'
import type { PelagoSidebarMode, PelagoStatusBarStyle } from './pelago-atelier-preferences'

let currentSlot: HTMLDivElement | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

export function registerPelagoSidebarDockSlot(el: HTMLDivElement | null): void {
  if (currentSlot === el) {
    return
  }
  currentSlot = el
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function usePelagoSidebarDockSlot(): HTMLDivElement | null {
  return useSyncExternalStore(
    subscribe,
    () => currentSlot,
    () => null
  )
}

/** Resolves Company Desk status-bar docking mode (sidebar-docked vs floating fallback vs bottom bar) and fit-panes key. */
export function usePelagoShellStatusBarLayout({
  statusBarRendered,
  workspaceTier,
  statusBarStyle,
  showDesktopSidebar,
  sidebarMode
}: {
  statusBarRendered: boolean
  workspaceTier: 'simple' | 'pro'
  statusBarStyle: PelagoStatusBarStyle
  showDesktopSidebar: boolean
  sidebarMode: PelagoSidebarMode
}): { isSidebarDocked: boolean; showFloatingBar: boolean; barKey: string } {
  const hasExternalQuotaProviders = useAppStore(
    (s) => (s.settings?.pelagoEnabledExternalAgents?.length ?? 0) > 0
  )
  const isSidebarDocked =
    statusBarRendered &&
    workspaceTier === 'simple' &&
    statusBarStyle === 'dock' &&
    !hasExternalQuotaProviders &&
    showDesktopSidebar &&
    sidebarMode === 'expanded'
  const showFloatingBar =
    statusBarRendered &&
    workspaceTier === 'simple' &&
    (statusBarStyle === 'floating' ||
      (statusBarStyle === 'dock' && !hasExternalQuotaProviders && !isSidebarDocked))
  const barKey = statusBarRendered
    ? workspaceTier === 'simple'
      ? isSidebarDocked
        ? 'sidebar-dock'
        : showFloatingBar
          ? 'floating'
          : statusBarStyle
      : 'bar'
    : 'none'
  return { isSidebarDocked, showFloatingBar, barKey }
}
