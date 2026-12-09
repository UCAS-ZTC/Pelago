// Synchronous Pelago overlay helper used by tests; production main/renderer load overlays lazily via pelago-locale-overlay-apply.ts.
import type { i18n as I18nInstance } from 'i18next'
import pelagoEn from './pelago-en.json'
import pelagoZhHant from './pelago-zh-Hant.json'
import pelagoZh from './pelago-zh.json'
import { applyPelagoLocaleOverlayData } from './pelago-locale-overlay-apply'

const PELAGO_LOCALE_OVERLAYS: Readonly<Record<string, Record<string, unknown>>> = {
  en: pelagoEn,
  zh: pelagoZh,
  'zh-Hant': pelagoZhHant
}

/** Deep-merges Pelago fork translations into an already-loaded locale resource bundle. */
export function applyPelagoLocaleOverlay(instance: I18nInstance, locale: string): void {
  applyPelagoLocaleOverlayData(instance, locale, PELAGO_LOCALE_OVERLAYS[locale])
}
