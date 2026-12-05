// Persisted Pelago progressive-disclosure experience mode ('simple' default | 'pro' | 'zen') via useSyncExternalStore.
import { useEffect, useSyncExternalStore } from 'react'
import { setPelagoCodeSidebarMode } from '@/components/sidebar/pelago-code-sidebar-mode-store'
import { useAppStore } from '@/store/index'

export type PelagoExperienceMode = 'simple' | 'pro' | 'zen'
type NonZenExperienceMode = 'simple' | 'pro'

const MODE_STORAGE_KEY = 'pelago.experienceMode.v1'
const LAST_NON_ZEN_STORAGE_KEY = 'pelago.lastNonZenExperienceMode.v1'

const listeners = new Set<() => void>()
let storageListenerAttached = false

function isExperienceMode(value: string | null): value is PelagoExperienceMode {
  return value === 'simple' || value === 'pro' || value === 'zen'
}

function readStoredMode(): PelagoExperienceMode {
  try {
    const raw = window.localStorage.getItem(MODE_STORAGE_KEY)
    return isExperienceMode(raw) ? raw : 'simple'
  } catch {
    return 'simple'
  }
}

function readStoredNonZenMode(): NonZenExperienceMode {
  try {
    const raw = window.localStorage.getItem(LAST_NON_ZEN_STORAGE_KEY)
    return raw === 'pro' ? 'pro' : 'simple'
  } catch {
    return 'simple'
  }
}

let cachedMode: PelagoExperienceMode | null = null
let cachedLastNonZen: NonZenExperienceMode | null = null

function syncDocumentModeAttribute(mode: PelagoExperienceMode): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-pelago-mode', mode)
  }
}

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

function handleStorageEvent(event: StorageEvent): void {
  if (event.key === LAST_NON_ZEN_STORAGE_KEY) {
    cachedLastNonZen = event.newValue === 'pro' ? 'pro' : 'simple'
    return
  }
  if (event.key !== MODE_STORAGE_KEY && event.key !== null) {
    return
  }
  const next = readStoredMode()
  if (next !== cachedMode) {
    cachedMode = next
    syncDocumentModeAttribute(next)
    notify()
  }
}

export function getPelagoExperienceMode(): PelagoExperienceMode {
  if (cachedMode === null) {
    cachedMode = typeof window === 'undefined' ? 'simple' : readStoredMode()
    syncDocumentModeAttribute(cachedMode)
  }
  return cachedMode
}

export function getLastNonZenExperienceMode(): NonZenExperienceMode {
  if (cachedLastNonZen === null) {
    cachedLastNonZen = typeof window === 'undefined' ? 'simple' : readStoredNonZenMode()
  }
  return cachedLastNonZen
}

export function setPelagoExperienceMode(
  mode: PelagoExperienceMode,
  options?: { syncCodeSidebar?: boolean }
): void {
  const prev = getPelagoExperienceMode()
  if (mode !== 'zen') {
    cachedLastNonZen = mode
    try {
      window.localStorage.setItem(LAST_NON_ZEN_STORAGE_KEY, mode)
    } catch {
      // Ignore storage quota or sandbox denials.
    }
  } else if (prev !== 'zen') {
    cachedLastNonZen = prev
    try {
      window.localStorage.setItem(LAST_NON_ZEN_STORAGE_KEY, prev)
    } catch {
      // Ignore storage quota or sandbox denials.
    }
  }

  cachedMode = mode
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, mode)
  } catch {
    // Ignore storage quota or sandbox denials.
  }
  syncDocumentModeAttribute(mode)

  if (options?.syncCodeSidebar !== false && mode !== 'zen') {
    setPelagoCodeSidebarMode(mode)
  }

  if (prev !== mode) {
    notify()
  }
}

export function exitPelagoZenMode(): void {
  if (getPelagoExperienceMode() !== 'zen') {
    return
  }
  setPelagoExperienceMode(getLastNonZenExperienceMode(), { syncCodeSidebar: false })
}

export function togglePelagoZenMode(): void {
  if (getPelagoExperienceMode() === 'zen') {
    exitPelagoZenMode()
  } else {
    setPelagoExperienceMode('zen', { syncCodeSidebar: false })
  }
}

/** Exits Zen mode and ensures the left sidebar reveals cleanly when triggered via Cmd/Ctrl+B, menu, or titlebar button. */
export function exitZenOnLeftSidebarToggle(): boolean {
  if (getPelagoExperienceMode() !== 'zen') {
    return false
  }
  const state = useAppStore.getState()
  if (state.activeView === 'settings') {
    return false
  }
  exitPelagoZenMode()
  if (!state.sidebarOpen) {
    state.setSidebarOpen(true)
  }
  return true
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!storageListenerAttached && typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorageEvent)
    storageListenerAttached = true
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && storageListenerAttached && typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorageEvent)
      storageListenerAttached = false
    }
  }
}

export function usePelagoExperienceMode(): PelagoExperienceMode {
  return useSyncExternalStore(subscribe, getPelagoExperienceMode, () => 'simple')
}

/** True when Zen mode actively hides workspace chrome (rail, sidebar, status bar) outside Settings. */
export function usePelagoZenHidesChrome(): boolean {
  const isZen = usePelagoExperienceMode() === 'zen'
  const isSettings = useAppStore((s) => s.activeView === 'settings')
  return isZen && !isSettings
}

/** Keeps `<html data-pelago-mode>` aligned across startup and mode switches. */
export function useSyncPelagoExperienceModeAttribute(): PelagoExperienceMode {
  const mode = usePelagoExperienceMode()
  useEffect(() => {
    syncDocumentModeAttribute(mode)
  }, [mode])
  return mode
}
