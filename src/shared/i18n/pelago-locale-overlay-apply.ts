// Applies a loaded Pelago translation overlay to an i18next instance without statically bundling JSON catalogs.
import type { i18n as I18nInstance } from 'i18next'

const appliedOverlaysByInstance = new WeakMap<I18nInstance, Set<string>>()

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Returns a new catalog object with `overlay` deep-merged over `base` without mutating either input. */
export function mergeLocaleCatalogWithOverlay(
  base: Record<string, unknown>,
  overlay: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!overlay) {
    return base
  }
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(overlay)) {
    const existing = merged[key]
    merged[key] =
      isPlainRecord(existing) && isPlainRecord(value)
        ? mergeLocaleCatalogWithOverlay(existing, value)
        : value
  }
  return merged
}

export function hasPelagoLocaleOverlayApplied(instance: I18nInstance, locale: string): boolean {
  return appliedOverlaysByInstance.get(instance)?.has(locale) ?? false
}

/** Deep-merges a Pelago translation overlay into an i18next locale bundle at most once per instance+locale. */
export function applyPelagoLocaleOverlayData(
  instance: I18nInstance,
  locale: string,
  overlay: Record<string, unknown> | undefined
): void {
  if (!overlay) {
    return
  }
  let applied = appliedOverlaysByInstance.get(instance)
  if (applied?.has(locale)) {
    return
  }
  instance.addResourceBundle(locale, 'translation', overlay, true, true)
  if (!applied) {
    applied = new Set<string>()
    appliedOverlaysByInstance.set(instance, applied)
  }
  applied.add(locale)
}
