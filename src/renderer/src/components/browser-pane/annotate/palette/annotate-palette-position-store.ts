import {
  DEFAULT_FLOATING_POSITION,
  createFloatingPositionStore,
  parseFloatingPosition,
  type FloatingPosition
} from '@/lib/overlay-interaction/floating-drag/floating-position-store'

// One app-wide position: people slide the palette off their own site's header, which sits in the same place on every page.
export const ANNOTATE_PALETTE_POSITION_STORAGE_KEY = 'orca.browser.annotate-palette-position-v2'
export const LEGACY_ANNOTATE_PALETTE_POSITION_STORAGE_KEY = 'orca.browser.annotate-palette-position'

/** Each axis is a 0–1 fraction of the palette's free travel in the page area. */
export type AnnotatePalettePosition = FloatingPosition

/** Bottom centre: where the palette first appears. */
export const DEFAULT_ANNOTATE_PALETTE_POSITION: AnnotatePalettePosition = DEFAULT_FLOATING_POSITION

/** Parses a stored value; a bare number is the earlier horizontal-only position mapped to the bottom default. */
export function parseAnnotatePalettePosition(raw: string | null): AnnotatePalettePosition {
  return parseFloatingPosition(raw, DEFAULT_ANNOTATE_PALETTE_POSITION)
}

/** Maps a pre-bottom saved top position (y=0 or bare horizontal number) to the bottom default, keeping x. */
export function migrateLegacyAnnotatePalettePosition(raw: string | null): AnnotatePalettePosition {
  const parsed = parseAnnotatePalettePosition(raw)
  return parsed.y === 0 ? { x: parsed.x, y: DEFAULT_ANNOTATE_PALETTE_POSITION.y } : parsed
}

const store = createFloatingPositionStore({
  storageKey: ANNOTATE_PALETTE_POSITION_STORAGE_KEY,
  defaultPosition: DEFAULT_ANNOTATE_PALETTE_POSITION,
  legacyStorageKey: LEGACY_ANNOTATE_PALETTE_POSITION_STORAGE_KEY,
  migrateLegacy: migrateLegacyAnnotatePalettePosition
})

export const getAnnotatePalettePosition = store.get
export const reloadAnnotatePalettePosition = store.reload
export const setAnnotatePalettePosition = store.set

/** The saved palette position (x 0.5 = centred, y 0 = top, y 1 = bottom). */
export const useAnnotatePalettePosition = store.usePosition
