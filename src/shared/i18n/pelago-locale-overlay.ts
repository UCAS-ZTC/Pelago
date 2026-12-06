// Merges standalone Pelago fork translations on top of upstream i18next bundles with zero upstream file conflicts.
import type { i18n as I18nInstance } from 'i18next'
import pelagoEn from './pelago-en.json'
import pelagoZhHant from './pelago-zh-Hant.json'
import pelagoZh from './pelago-zh.json'

const PELAGO_LOCALE_OVERLAYS: Readonly<Record<string, Record<string, unknown>>> = {
  en: pelagoEn,
  zh: pelagoZh,
  'zh-Hant': pelagoZhHant
}

/** Deep-merges Pelago fork translations into an already-loaded locale resource bundle. */
export function applyPelagoLocaleOverlay(instance: I18nInstance, locale: string): void {
  const overlay = PELAGO_LOCALE_OVERLAYS[locale]
  if (!overlay) {
    return
  }
  if (instance.getResource(locale, 'translation', 'ztc.brand.name') !== undefined) {
    return
  }
  instance.addResourceBundle(locale, 'translation', overlay, true, true)
}
