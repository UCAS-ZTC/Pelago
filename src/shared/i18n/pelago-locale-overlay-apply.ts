// Applies a loaded Pelago translation overlay to an i18next instance without statically bundling JSON catalogs.
import type { i18n as I18nInstance } from 'i18next'
import { sanitizePelagoLocaleCatalog } from './pelago-brand-copy'

const appliedOverlaysByInstance = new WeakMap<I18nInstance, Set<string>>()
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const MAX_MERGE_DEPTH = 16

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function setSafeProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  })
}

function mergeCatalogRecords(
  base: Record<string, unknown>,
  overlay: Record<string, unknown>,
  depth: number
): Record<string, unknown> {
  if (depth <= 0) {
    return {}
  }
  const merged: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(base)) {
    if (!FORBIDDEN_KEYS.has(key)) {
      setSafeProperty(merged, key, value)
    }
  }
  for (const [key, value] of Object.entries(overlay)) {
    if (FORBIDDEN_KEYS.has(key)) {
      continue
    }
    const existing = Object.hasOwn(merged, key) ? merged[key] : undefined
    const nextValue =
      isPlainRecord(existing) && isPlainRecord(value)
        ? depth > 1
          ? mergeCatalogRecords(existing, value, depth - 1)
          : {}
        : isPlainRecord(value) && depth <= 1
          ? {}
          : value
    setSafeProperty(merged, key, nextValue)
  }
  return merged
}

/** Returns a new catalog object with sanitized `overlay` deep-merged over sanitized `base` without mutating either input. */
export function mergeLocaleCatalogWithOverlay(
  base: Record<string, unknown>,
  overlay: Record<string, unknown> | undefined
): Record<string, unknown> {
  const sanitizedBase = sanitizePelagoLocaleCatalog(base)
  if (!overlay) {
    return sanitizedBase
  }
  const sanitizedOverlay = sanitizePelagoLocaleCatalog(overlay)
  return mergeCatalogRecords(sanitizedBase, sanitizedOverlay, MAX_MERGE_DEPTH)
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
  instance.addResourceBundle(
    locale,
    'translation',
    sanitizePelagoLocaleCatalog(overlay),
    true,
    true
  )
  if (!applied) {
    applied = new Set<string>()
    appliedOverlaysByInstance.set(instance, applied)
  }
  applied.add(locale)
}
