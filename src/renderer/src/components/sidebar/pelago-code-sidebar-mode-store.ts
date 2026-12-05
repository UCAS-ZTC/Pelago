// Persistent mode store toggling Code sidebar between Simple (Projects -> Sessions) and Pro (Worktree Tree).
import { useSyncExternalStore } from 'react'

export type PelagoCodeSidebarMode = 'simple' | 'pro'

const STORAGE_KEY = 'pelago.codeSidebarMode.v1'

let mode: PelagoCodeSidebarMode = loadInitialMode()
const listeners = new Set<() => void>()

function loadInitialMode(): PelagoCodeSidebarMode {
  if (typeof window === 'undefined') {
    return 'simple'
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    return raw === 'pro' ? 'pro' : 'simple'
  } catch {
    return 'simple'
  }
}

function persist(next: PelagoCodeSidebarMode): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, next)
  } catch {
    // Ignore storage failures in restricted contexts.
  }
}

function emit(): void {
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot(): PelagoCodeSidebarMode {
  return mode
}

export function usePelagoCodeSidebarMode(): PelagoCodeSidebarMode {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function setPelagoCodeSidebarMode(next: PelagoCodeSidebarMode): void {
  if (mode === next) {
    return
  }
  mode = next
  persist(next)
  emit()
}

export function togglePelagoCodeSidebarMode(): PelagoCodeSidebarMode {
  const next: PelagoCodeSidebarMode = mode === 'simple' ? 'pro' : 'simple'
  setPelagoCodeSidebarMode(next)
  return next
}
