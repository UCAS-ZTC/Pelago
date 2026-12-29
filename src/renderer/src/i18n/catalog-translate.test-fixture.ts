// Translates as a Chinese reader sees it: the shipped catalog, with the English default where a key is missing.
import zh from '../../../shared/i18n/pelago-zh.json'
import type { Translate } from './use-translate'

/** Catalog keys may hold dots themselves, as event names do. */
function lookUp(node: unknown, key: string): string | null {
  if (typeof node !== 'object' || node === null) {
    return null
  }
  for (const [name, value] of Object.entries(node)) {
    if (name === key) {
      return typeof value === 'string' ? value : null
    }
    const found = key.startsWith(`${name}.`) ? lookUp(value, key.slice(name.length + 1)) : null
    if (found !== null) {
      return found
    }
  }
  return null
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests call it with a key, a default and values.
export const translateZh = ((key: string, fallback: string, values?: Record<string, unknown>) =>
  (lookUp(zh, key) ?? fallback).replace(/\{\{(\w+)\}\}/g, (slot, name: string) =>
    values && Object.hasOwn(values, name) ? String(values[name]) : slot
  )) as Translate
