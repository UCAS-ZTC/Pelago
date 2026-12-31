import { useSyncExternalStore } from 'react'

/** Each axis is a 0–1 fraction of a floating overlay's free travel inside its bounds. */
export type FloatingPosition = { x: number; y: number }

/** Bottom centre: the default resting spot for bottom-docked floating overlays. */
export const DEFAULT_FLOATING_POSITION: FloatingPosition = { x: 0.5, y: 1 }

function tryParseCoordinate(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : null
}

function clampUnit(value: unknown, fallback: number): number {
  return tryParseCoordinate(value) ?? fallback
}

function tryParseStoredFloatingPosition(
  raw: string | null,
  fallback: FloatingPosition
): FloatingPosition | null {
  if (raw === null) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed === 'number') {
    const x = tryParseCoordinate(parsed)
    return x === null ? null : { x, y: fallback.y }
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null
  }
  const x = 'x' in parsed ? tryParseCoordinate(parsed.x) : null
  const y = 'y' in parsed ? tryParseCoordinate(parsed.y) : null
  if (x === null && y === null) {
    return null
  }
  return {
    x: x ?? fallback.x,
    y: y ?? fallback.y
  }
}

/** Parses a stored value; a bare number is an earlier horizontal-only value mapped onto the default Y. */
export function parseFloatingPosition(
  raw: string | null,
  fallback: FloatingPosition = DEFAULT_FLOATING_POSITION
): FloatingPosition {
  return tryParseStoredFloatingPosition(raw, fallback) ?? fallback
}

export type FloatingPositionStore = {
  get: () => FloatingPosition
  set: (position: FloatingPosition) => void
  reload: () => FloatingPosition
  subscribe: (listener: () => void) => () => void
  usePosition: () => FloatingPosition
}

/** LocalStorage-backed 2D position store shared across floating overlays (palette, home capsule). */
export function createFloatingPositionStore({
  storageKey,
  defaultPosition = DEFAULT_FLOATING_POSITION,
  legacyStorageKey,
  migrateLegacy
}: {
  storageKey: string
  defaultPosition?: FloatingPosition
  legacyStorageKey?: string
  migrateLegacy?: (raw: string | null) => FloatingPosition
}): FloatingPositionStore {
  let cachedPosition: FloatingPosition | null = null
  let persistedCurrent = false
  const listeners = new Set<() => void>()

  const writeStoredPosition = (position: FloatingPosition): boolean => {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(position))
      persistedCurrent = true
      return true
    } catch {
      persistedCurrent = false
      // Storage write can fail in restricted environments; still keep the position in memory.
      return false
    }
  }

  const readStoredPosition = (): FloatingPosition => {
    try {
      const raw = window.localStorage.getItem(storageKey)
      const parsed = tryParseStoredFloatingPosition(raw, defaultPosition)
      if (parsed !== null) {
        persistedCurrent = true
        return parsed
      }
      if (legacyStorageKey && migrateLegacy) {
        const legacyRaw = window.localStorage.getItem(legacyStorageKey)
        if (legacyRaw !== null) {
          const migrated = migrateLegacy(legacyRaw)
          writeStoredPosition(migrated)
          return migrated
        }
      }
      if (raw !== null) {
        writeStoredPosition(defaultPosition)
      } else {
        persistedCurrent = true
      }
      return defaultPosition
    } catch {
      return defaultPosition
    }
  }

  const get = (): FloatingPosition => {
    cachedPosition ??= readStoredPosition()
    return cachedPosition
  }

  const reload = (): FloatingPosition => {
    const prev = cachedPosition
    cachedPosition = null
    persistedCurrent = false
    const next = get()
    if (!prev || prev.x !== next.x || prev.y !== next.y) {
      for (const listener of listeners) {
        listener()
      }
    }
    return next
  }

  const set = (position: FloatingPosition): void => {
    const next = {
      x: clampUnit(position.x, defaultPosition.x),
      y: clampUnit(position.y, defaultPosition.y)
    }
    const current = get()
    const changed = next.x !== current.x || next.y !== current.y
    if (persistedCurrent && !changed) {
      return
    }
    cachedPosition = next
    writeStoredPosition(next)
    if (changed) {
      for (const listener of listeners) {
        listener()
      }
    }
  }

  const subscribe = (listener: () => void): (() => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  const usePosition = (): FloatingPosition => useSyncExternalStore(subscribe, get, get)

  return { get, set, reload, subscribe, usePosition }
}
