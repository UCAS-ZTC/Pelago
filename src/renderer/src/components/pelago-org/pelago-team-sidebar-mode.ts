// Persisted 3-mode Team Sidebar preference ('dept' | 'chief' | 'all') & collapsed dept set synced across sidebars and windows.
import { useSyncExternalStore } from 'react'

export type TeamSidebarViewMode = 'dept' | 'chief' | 'all'

const MODE_STORAGE_KEY = 'pelago.teamSidebar.viewMode.v1'
const COLLAPSED_STORAGE_PREFIX = 'pelago.teamSidebar.collapsedDepts.v1:'
const modeListeners = new Set<() => void>()
const collapsedListeners = new Set<() => void>()
const EMPTY_SET: ReadonlySet<string> = new Set()

let cachedMode: TeamSidebarViewMode | null = null
const collapsedCache = new Map<string, ReadonlySet<string>>()
let storageBound = false

function ensureStorageListener(): void {
  if (storageBound || typeof window === 'undefined') {
    return
  }
  storageBound = true
  window.addEventListener('storage', (event) => {
    if (event.key === null || event.key === MODE_STORAGE_KEY) {
      cachedMode = null
      for (const listener of modeListeners) {
        listener()
      }
    }
    if (event.key === null || event.key.startsWith(COLLAPSED_STORAGE_PREFIX)) {
      if (event.key === null) {
        collapsedCache.clear()
      } else {
        collapsedCache.delete(event.key.slice(COLLAPSED_STORAGE_PREFIX.length))
      }
      for (const listener of collapsedListeners) {
        listener()
      }
    }
  })
}

function parseMode(raw: string | null): TeamSidebarViewMode {
  return raw === 'chief' || raw === 'all' || raw === 'dept' ? raw : 'dept'
}

function readMode(): TeamSidebarViewMode {
  ensureStorageListener()
  if (cachedMode !== null) {
    return cachedMode
  }
  try {
    cachedMode = parseMode(window.localStorage.getItem(MODE_STORAGE_KEY))
  } catch {
    cachedMode = 'dept'
  }
  return cachedMode
}

export function setPelagoTeamSidebarMode(next: TeamSidebarViewMode): void {
  if (readMode() === next) {
    return
  }
  cachedMode = next
  try {
    window.localStorage.setItem(MODE_STORAGE_KEY, next)
  } catch {
    // Ignore storage quota / private-mode errors.
  }
  for (const listener of modeListeners) {
    listener()
  }
}

export function usePelagoTeamSidebarMode(): TeamSidebarViewMode {
  return useSyncExternalStore(
    (listener) => {
      ensureStorageListener()
      modeListeners.add(listener)
      return () => modeListeners.delete(listener)
    },
    readMode,
    () => 'dept'
  )
}

function readCollapsedDepts(hostId: string): ReadonlySet<string> {
  ensureStorageListener()
  const existing = collapsedCache.get(hostId)
  if (existing) {
    return existing
  }
  let parsedSet: ReadonlySet<string> = EMPTY_SET
  try {
    const raw = window.localStorage.getItem(`${COLLAPSED_STORAGE_PREFIX}${hostId}`)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        parsedSet = new Set(parsed.filter((entry): entry is string => typeof entry === 'string'))
      }
    }
  } catch {
    parsedSet = EMPTY_SET
  }
  collapsedCache.set(hostId, parsedSet)
  return parsedSet
}

export function toggleCollapsedSidebarDept(hostId: string, deptId: string): void {
  const prev = readCollapsedDepts(hostId)
  const next = new Set(prev)
  if (next.has(deptId)) {
    next.delete(deptId)
  } else {
    next.add(deptId)
  }
  collapsedCache.set(hostId, next)
  try {
    window.localStorage.setItem(`${COLLAPSED_STORAGE_PREFIX}${hostId}`, JSON.stringify([...next]))
  } catch {
    // Ignore storage quota / private-mode errors.
  }
  for (const listener of collapsedListeners) {
    listener()
  }
}

export function useCollapsedSidebarDepts(hostId: string): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      ensureStorageListener()
      collapsedListeners.add(listener)
      return () => collapsedListeners.delete(listener)
    },
    () => readCollapsedDepts(hostId),
    () => EMPTY_SET
  )
}
