// Persisted Pelago onboarding preferences (primary workflow focus & dismissible checklist flags) via useSyncExternalStore.
import { useSyncExternalStore } from 'react'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export type PelagoPrimaryFocus = 'both' | 'team' | 'code'

const FOCUS_STORAGE_KEY = 'pelago.primaryFocus.v1'
const QUICK_START_DISMISSED_KEY = 'pelago.quickStartDismissed.v1'
const SETTINGS_CHECKLIST_DISMISSED_KEY = 'pelago.settingsChecklistDismissed.v1'

export const PELAGO_OPEN_WELCOME_EVENT = 'pelago:open-welcome-wizard'
export const PELAGO_ONBOARDING_VERSION = '2.0'

const listeners = new Set<() => void>()
let storageAttached = false

type OnboardingPrefsSnapshot = {
  primaryFocus: PelagoPrimaryFocus
  quickStartDismissed: boolean
  settingsChecklistDismissed: boolean
}

const DEFAULT_SNAPSHOT: OnboardingPrefsSnapshot = {
  primaryFocus: 'both',
  quickStartDismissed: false,
  settingsChecklistDismissed: false
}

let cachedSnapshot: OnboardingPrefsSnapshot | null = null

function parseFocus(raw: string | null): PelagoPrimaryFocus {
  return raw === 'team' || raw === 'code' || raw === 'both' ? raw : 'both'
}

function readSnapshot(): OnboardingPrefsSnapshot {
  if (typeof window === 'undefined') {
    return DEFAULT_SNAPSHOT
  }
  try {
    return {
      primaryFocus: parseFocus(window.localStorage.getItem(FOCUS_STORAGE_KEY)),
      quickStartDismissed: window.localStorage.getItem(QUICK_START_DISMISSED_KEY) === '1',
      settingsChecklistDismissed:
        window.localStorage.getItem(SETTINGS_CHECKLIST_DISMISSED_KEY) === '1'
    }
  } catch {
    return DEFAULT_SNAPSHOT
  }
}

function getSnapshot(): OnboardingPrefsSnapshot {
  if (cachedSnapshot === null) {
    cachedSnapshot = readSnapshot()
  }
  return cachedSnapshot
}

function notify(): void {
  for (const listener of listeners) {
    listener()
  }
}

function updateCached(next: OnboardingPrefsSnapshot): void {
  const prev = getSnapshot()
  if (
    prev.primaryFocus === next.primaryFocus &&
    prev.quickStartDismissed === next.quickStartDismissed &&
    prev.settingsChecklistDismissed === next.settingsChecklistDismissed
  ) {
    return
  }
  cachedSnapshot = next
  notify()
}

function handleStorage(event: StorageEvent): void {
  if (event.storageArea && event.storageArea !== window.localStorage) {
    return
  }
  if (
    event.key !== null &&
    event.key !== FOCUS_STORAGE_KEY &&
    event.key !== QUICK_START_DISMISSED_KEY &&
    event.key !== SETTINGS_CHECKLIST_DISMISSED_KEY
  ) {
    return
  }
  updateCached(readSnapshot())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!storageAttached && typeof window !== 'undefined') {
    cachedSnapshot = readSnapshot()
    window.addEventListener('storage', handleStorage)
    storageAttached = true
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && storageAttached && typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage)
      storageAttached = false
      cachedSnapshot = null
    }
  }
}

export function getPelagoPrimaryFocus(): PelagoPrimaryFocus {
  return getSnapshot().primaryFocus
}

export function setPelagoPrimaryFocus(focus: PelagoPrimaryFocus): void {
  try {
    window.localStorage.setItem(FOCUS_STORAGE_KEY, focus)
  } catch {
    // Ignore storage quota or sandbox denials.
  }
  updateCached({ ...getSnapshot(), primaryFocus: focus })
}

export function setPelagoQuickStartDismissed(dismissed: boolean): void {
  try {
    if (dismissed) {
      window.localStorage.setItem(QUICK_START_DISMISSED_KEY, '1')
    } else {
      window.localStorage.removeItem(QUICK_START_DISMISSED_KEY)
    }
  } catch {
    // Ignore storage quota or sandbox denials.
  }
  updateCached({ ...getSnapshot(), quickStartDismissed: dismissed })
}

export function setPelagoSettingsChecklistDismissed(dismissed: boolean): void {
  try {
    if (dismissed) {
      window.localStorage.setItem(SETTINGS_CHECKLIST_DISMISSED_KEY, '1')
    } else {
      window.localStorage.removeItem(SETTINGS_CHECKLIST_DISMISSED_KEY)
    }
  } catch {
    // Ignore storage quota or sandbox denials.
  }
  updateCached({ ...getSnapshot(), settingsChecklistDismissed: dismissed })
}

export function usePelagoOnboardingPreferences(): OnboardingPrefsSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_SNAPSHOT)
}

/** Dispatches a global request to open the unified 4-step Pelago onboarding wizard from any view or Cmd+J. */
export function openPelagoWelcomeWizard(
  initialStep: 1 | 2 | 3 | 4 = 1,
  target?: ZtcCardsRuntimeTarget
): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(PELAGO_OPEN_WELCOME_EVENT, { detail: { initialStep, target } })
    )
  }
}
