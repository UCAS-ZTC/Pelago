// Persisted Pelago v0.0.7 Executive Atelier preferences: 3-state sidebar, monogram avatars, configurable quota bar, drawer auto-mode, and built-in palette.
import { useSyncExternalStore } from 'react'

export type PelagoSidebarMode = 'expanded' | 'rail' | 'hidden'
export type PelagoAvatarStyle = 'monogram' | 'mascot'
export type PelagoStatusBarStyle = 'dock' | 'floating' | 'compact'
export type PelagoDrawerOverride = 'auto' | 'open' | 'closed'
export type PelagoBuiltInPalette = 'archipelago' | 'classic'

const SIDEBAR_MODE_KEY = 'pelago.companySidebarMode.v1'
const LEGACY_SIDEBAR_OPEN_KEY = 'pelago.companySidebarOpen.v1'
const AVATAR_STYLE_KEY = 'pelago.avatarStyle.v1'
const STATUS_BAR_STYLE_KEY = 'pelago.statusBarStyle.v1'
const STATUS_BAR_QUIET_META_KEY = 'pelago.statusBarQuietMeta.v1'
const DRAWER_OVERRIDE_KEY = 'pelago.employeeDrawerOverride.v1'
const BUILTIN_PALETTE_KEY = 'pelago.builtInPalette.v1'

const TRACKED_KEYS = new Set([
  SIDEBAR_MODE_KEY,
  LEGACY_SIDEBAR_OPEN_KEY,
  AVATAR_STYLE_KEY,
  STATUS_BAR_STYLE_KEY,
  STATUS_BAR_QUIET_META_KEY,
  DRAWER_OVERRIDE_KEY,
  BUILTIN_PALETTE_KEY
])

type Listener = () => void
const listeners = new Set<Listener>()
let storageBound = false

let cachedSidebarMode: PelagoSidebarMode | null = null
let cachedAvatarStyle: PelagoAvatarStyle | null = null
let cachedStatusBarStyle: PelagoStatusBarStyle | null = null
let cachedQuietMeta: boolean | null = null
let cachedDrawerOverride: PelagoDrawerOverride | null = null
let cachedPalette: PelagoBuiltInPalette | null = null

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

function parseSidebarMode(): PelagoSidebarMode {
  const raw = readStorage(SIDEBAR_MODE_KEY)
  if (raw === 'expanded' || raw === 'rail' || raw === 'hidden') {
    return raw
  }
  return readStorage(LEGACY_SIDEBAR_OPEN_KEY) === '0' ? 'hidden' : 'expanded'
}

function parseAvatarStyle(raw: string | null): PelagoAvatarStyle {
  return raw === 'mascot' ? 'mascot' : 'monogram'
}

function parseStatusBarStyle(raw: string | null): PelagoStatusBarStyle {
  if (raw === 'floating' || raw === 'compact') {
    return raw
  }
  return 'dock'
}

function parseQuietMeta(raw: string | null): boolean {
  return raw !== '0'
}

function parseDrawerOverride(raw: string | null): PelagoDrawerOverride {
  if (raw === 'open' || raw === 'closed') {
    return raw
  }
  return 'auto'
}

function parseBuiltInPalette(raw: string | null): PelagoBuiltInPalette {
  return raw === 'classic' ? 'classic' : 'archipelago'
}

export function applyPelagoBuiltInPaletteToDocument(palette: PelagoBuiltInPalette): void {
  if (typeof document === 'undefined') {
    return
  }
  if (palette === 'classic') {
    document.documentElement.dataset.pelagoTheme = 'classic'
  } else {
    delete document.documentElement.dataset.pelagoTheme
  }
}

function onStorage(event: StorageEvent): void {
  if (event.key !== null && !TRACKED_KEYS.has(event.key)) {
    return
  }
  cachedSidebarMode = parseSidebarMode()
  cachedAvatarStyle = parseAvatarStyle(readStorage(AVATAR_STYLE_KEY))
  cachedStatusBarStyle = parseStatusBarStyle(readStorage(STATUS_BAR_STYLE_KEY))
  cachedQuietMeta = parseQuietMeta(readStorage(STATUS_BAR_QUIET_META_KEY))
  cachedDrawerOverride = parseDrawerOverride(readStorage(DRAWER_OVERRIDE_KEY))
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
      cachedSidebarMode = null
      cachedAvatarStyle = null
      cachedStatusBarStyle = null
      cachedQuietMeta = null
      cachedDrawerOverride = null
      cachedPalette = null
    }
  }
}

export function getPelagoSidebarMode(): PelagoSidebarMode {
  cachedSidebarMode ??= parseSidebarMode()
  return cachedSidebarMode
}

export function setPelagoSidebarMode(next: PelagoSidebarMode): void {
  if (getPelagoSidebarMode() === next) {
    return
  }
  cachedSidebarMode = next
  writeStorage(SIDEBAR_MODE_KEY, next)
  writeStorage(LEGACY_SIDEBAR_OPEN_KEY, next === 'hidden' ? '0' : '1')
  notify()
}

export function usePelagoSidebarMode(): PelagoSidebarMode {
  return useSyncExternalStore(subscribe, getPelagoSidebarMode, () => 'expanded')
}

export function getPelagoAvatarStyle(): PelagoAvatarStyle {
  cachedAvatarStyle ??= parseAvatarStyle(readStorage(AVATAR_STYLE_KEY))
  return cachedAvatarStyle
}

export function setPelagoAvatarStyle(next: PelagoAvatarStyle): void {
  if (getPelagoAvatarStyle() === next) {
    return
  }
  cachedAvatarStyle = next
  writeStorage(AVATAR_STYLE_KEY, next)
  notify()
}

export function usePelagoAvatarStyle(): PelagoAvatarStyle {
  return useSyncExternalStore(subscribe, getPelagoAvatarStyle, () => 'monogram')
}

export function getPelagoStatusBarStyle(): PelagoStatusBarStyle {
  cachedStatusBarStyle ??= parseStatusBarStyle(readStorage(STATUS_BAR_STYLE_KEY))
  return cachedStatusBarStyle
}

export function setPelagoStatusBarStyle(next: PelagoStatusBarStyle): void {
  if (getPelagoStatusBarStyle() === next) {
    return
  }
  cachedStatusBarStyle = next
  writeStorage(STATUS_BAR_STYLE_KEY, next)
  notify()
}

export function usePelagoStatusBarStyle(): PelagoStatusBarStyle {
  return useSyncExternalStore(subscribe, getPelagoStatusBarStyle, () => 'dock')
}

export function getPelagoStatusBarQuietMeta(): boolean {
  cachedQuietMeta ??= parseQuietMeta(readStorage(STATUS_BAR_QUIET_META_KEY))
  return cachedQuietMeta
}

export function setPelagoStatusBarQuietMeta(quiet: boolean): void {
  if (getPelagoStatusBarQuietMeta() === quiet) {
    return
  }
  cachedQuietMeta = quiet
  writeStorage(STATUS_BAR_QUIET_META_KEY, quiet ? '1' : '0')
  notify()
}

export function usePelagoStatusBarQuietMeta(): boolean {
  return useSyncExternalStore(subscribe, getPelagoStatusBarQuietMeta, () => true)
}

export function getPelagoDrawerOverride(): PelagoDrawerOverride {
  cachedDrawerOverride ??= parseDrawerOverride(readStorage(DRAWER_OVERRIDE_KEY))
  return cachedDrawerOverride
}

export function setPelagoDrawerOverride(next: PelagoDrawerOverride): void {
  if (getPelagoDrawerOverride() === next) {
    return
  }
  cachedDrawerOverride = next
  writeStorage(DRAWER_OVERRIDE_KEY, next)
  notify()
}

export function usePelagoDrawerOverride(): PelagoDrawerOverride {
  return useSyncExternalStore(subscribe, getPelagoDrawerOverride, () => 'auto')
}

export function getPelagoBuiltInPalette(): PelagoBuiltInPalette {
  cachedPalette ??= parseBuiltInPalette(readStorage(BUILTIN_PALETTE_KEY))
  return cachedPalette
}

export function setPelagoBuiltInPalette(next: PelagoBuiltInPalette): void {
  if (getPelagoBuiltInPalette() === next) {
    return
  }
  cachedPalette = next
  writeStorage(BUILTIN_PALETTE_KEY, next)
  applyPelagoBuiltInPaletteToDocument(next)
  notify()
}

export function usePelagoBuiltInPalette(): PelagoBuiltInPalette {
  return useSyncExternalStore(subscribe, getPelagoBuiltInPalette, () => 'archipelago')
}

/** Deterministic 0..5 monogram palette slot derived from bot id/name. */
export function hashPelagoMonogramSlot(seed: string): number {
  let hash = 2166136261
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) % 6
}

// Synchronously apply persisted Classic palette before first paint & plugin-theme built-in snapshot.
if (typeof document !== 'undefined') {
  applyPelagoBuiltInPaletteToDocument(getPelagoBuiltInPalette())
}
