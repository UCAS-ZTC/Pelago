// Persisted built-in surface palette (Nebula Aura Light/Violet vs Classic) with main-process settings sync and one-shot legacy localStorage migration.
import { useSyncExternalStore } from 'react'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'

export type PelagoBuiltInPalette = 'archipelago' | 'classic'
export type PersistedBuiltInPalette = NonNullable<GlobalSettings['appearanceBuiltInPalette']>

const BUILTIN_PALETTE_KEY = 'pelago.builtInPalette.v1'
const BUILTIN_PALETTE_MIGRATED_KEY = 'pelago.builtInPalette.migratedToSettings.v1'

type Listener = () => void
const listeners = new Set<Listener>()
let storageBound = false
let cachedPalette: PelagoBuiltInPalette | null = null
let legacyPaletteMigrationInFlight = false
let pendingDirectWriteTarget: PersistedBuiltInPalette | null = null

function readStorage(key: string): string | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value)
    }
  } catch {
    // Ignore storage quota or sandbox denials.
  }
}

function notify(): void {
  for (const fn of listeners) {
    fn()
  }
}

function parseBuiltInPalette(raw: string | null): PelagoBuiltInPalette {
  return raw === 'classic' ? 'classic' : 'archipelago'
}

export function persistedPaletteToPelagoPalette(
  palette: GlobalSettings['appearanceBuiltInPalette'] | undefined
): PelagoBuiltInPalette {
  return palette === 'classic' ? 'classic' : 'archipelago'
}

export function pelagoPaletteToPersistedPalette(
  palette: PelagoBuiltInPalette
): PersistedBuiltInPalette {
  return palette === 'classic' ? 'classic' : 'nebula-aura'
}

export function applyPelagoBuiltInPaletteToDocument(
  palette: PelagoBuiltInPalette,
  isDark?: boolean
): void {
  if (typeof document === 'undefined') {
    return
  }
  const root = document.documentElement
  const next =
    palette === 'classic'
      ? 'classic'
      : (isDark ?? root.classList.contains('dark'))
        ? 'nebula-aura-violet'
        : 'nebula-aura-light'
  if (root.dataset.pelagoTheme !== next) {
    root.dataset.pelagoTheme = next
  }
}

function onStorage(event: StorageEvent): void {
  if (event.key !== null && event.key !== BUILTIN_PALETTE_KEY) {
    return
  }
  cachedPalette = parseBuiltInPalette(readStorage(BUILTIN_PALETTE_KEY))
  applyPelagoBuiltInPaletteToDocument(cachedPalette)
  notify()
}

function subscribe(listener: Listener): () => void {
  if (!storageBound && typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
    storageBound = true
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && storageBound && typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
      storageBound = false
      cachedPalette = null
    }
  }
}

export function getPelagoBuiltInPalette(): PelagoBuiltInPalette {
  cachedPalette ??= parseBuiltInPalette(readStorage(BUILTIN_PALETTE_KEY))
  return cachedPalette
}

export function syncPelagoBuiltInPaletteFromSettings(
  palette: GlobalSettings['appearanceBuiltInPalette'] | undefined,
  isDark?: boolean
): PelagoBuiltInPalette {
  // Preserve legacy Classic choice while its one-shot settings write is in flight.
  if (legacyPaletteMigrationInFlight && palette !== 'classic') {
    applyPelagoBuiltInPaletteToDocument('classic', isDark)
    return 'classic'
  }
  // Preserve a direct setPelagoBuiltInPalette write until settings.set resolves back into the store.
  if (pendingDirectWriteTarget !== null && palette !== pendingDirectWriteTarget) {
    const pending = persistedPaletteToPelagoPalette(pendingDirectWriteTarget)
    applyPelagoBuiltInPaletteToDocument(pending, isDark)
    return pending
  }
  const next = persistedPaletteToPelagoPalette(palette)
  const changed = getPelagoBuiltInPalette() !== next
  cachedPalette = next
  writeStorage(BUILTIN_PALETTE_KEY, next)
  applyPelagoBuiltInPaletteToDocument(next, isDark)
  if (changed) {
    notify()
  }
  return next
}

/** One-shot main-window migration from legacy localStorage 'classic' choice into persisted GlobalSettings.
 *  Stamps the migration marker only after persist resolves so a failed write retries on next launch. */
export function migrateLegacyBuiltInPaletteToSettings(
  settings: Pick<GlobalSettings, 'appearanceBuiltInPalette'>,
  persist: (updates: Partial<GlobalSettings>) => unknown
): PelagoBuiltInPalette {
  if (readStorage(BUILTIN_PALETTE_MIGRATED_KEY) !== '1') {
    if (
      readStorage(BUILTIN_PALETTE_KEY) === 'classic' &&
      settings.appearanceBuiltInPalette !== 'classic'
    ) {
      const changed = getPelagoBuiltInPalette() !== 'classic'
      cachedPalette = 'classic'
      applyPelagoBuiltInPaletteToDocument('classic')
      if (changed) {
        notify()
      }
      if (!legacyPaletteMigrationInFlight) {
        legacyPaletteMigrationInFlight = true
        void Promise.resolve(persist({ appearanceBuiltInPalette: 'classic' }))
          .then(() => {
            writeStorage(BUILTIN_PALETTE_MIGRATED_KEY, '1')
          })
          .catch(() => undefined)
          .finally(() => {
            legacyPaletteMigrationInFlight = false
          })
      }
      return 'classic'
    }
    writeStorage(BUILTIN_PALETTE_MIGRATED_KEY, '1')
  }
  return syncPelagoBuiltInPaletteFromSettings(settings.appearanceBuiltInPalette)
}

export function setPelagoBuiltInPalette(
  next: PelagoBuiltInPalette,
  options?: { persist?: boolean }
): void {
  legacyPaletteMigrationInFlight = false
  pendingDirectWriteTarget = null
  const changed = getPelagoBuiltInPalette() !== next
  cachedPalette = next
  writeStorage(BUILTIN_PALETTE_KEY, next)
  writeStorage(BUILTIN_PALETTE_MIGRATED_KEY, '1')
  applyPelagoBuiltInPaletteToDocument(next)
  if (changed) {
    notify()
  }
  if (options?.persist !== false && typeof window !== 'undefined') {
    const persisted = pelagoPaletteToPersistedPalette(next)
    const settingsSet = window.api?.settings?.set
    if (typeof settingsSet === 'function') {
      pendingDirectWriteTarget = persisted
      void Promise.resolve(settingsSet({ appearanceBuiltInPalette: persisted }))
        .then(async (updated) => {
          if (updated) {
            const { useAppStore } = await import('@/store/index')
            useAppStore.setState?.({ settings: updated })
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (pendingDirectWriteTarget === persisted) {
            pendingDirectWriteTarget = null
          }
        })
    }
  }
}

export function usePelagoBuiltInPalette(): PelagoBuiltInPalette {
  return useSyncExternalStore(subscribe, getPelagoBuiltInPalette, () => 'archipelago')
}

export function resetPelagoBuiltInPaletteStateForTesting(): void {
  cachedPalette = null
  legacyPaletteMigrationInFlight = false
  pendingDirectWriteTarget = null
}

// Synchronously apply persisted Classic palette before first paint & plugin-theme built-in snapshot.
if (typeof document !== 'undefined') {
  applyPelagoBuiltInPaletteToDocument(getPelagoBuiltInPalette())
}
