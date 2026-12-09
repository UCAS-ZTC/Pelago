import { getSystemLanguageDetection } from './system-language'
import type { i18n as I18nInstance } from 'i18next'

import { createOrcaI18n } from '../../shared/i18n/orca-i18n-instance'
import {
  applyPelagoLocaleOverlayData,
  mergeLocaleCatalogWithOverlay
} from '../../shared/i18n/pelago-locale-overlay-apply'
import pelagoEnOverlay from '../../shared/i18n/pelago-en.json'
import {
  DEFAULT_UI_LOCALE,
  resolveBundledUiLocale,
  type PelagoBundledUiLocale
} from '../../shared/i18n/ui-locale'
import { UI_LANGUAGE_SYSTEM, type UiLanguage } from '../../shared/i18n/ui-language'

let languageGeneration = 0

// English uses caller fallbacks; load only Pelago's maintained non-English catalogs after startup.
const LAZY_LOCALE_LOADERS: Record<
  Exclude<PelagoBundledUiLocale, 'en'>,
  () => Promise<{ default: Record<string, unknown> }>
> = {
  zh: () => import('../../renderer/src/i18n/locales/zh.json'),
  'zh-Hant': () => import('../../renderer/src/i18n/locales/zh-Hant.json')
}
const LAZY_LOCALE_LOADER_MAP = new Map<string, () => Promise<{ default: Record<string, unknown> }>>(
  Object.entries(LAZY_LOCALE_LOADERS)
)

const LAZY_PELAGO_OVERLAY_LOADERS: Record<
  Exclude<PelagoBundledUiLocale, 'en'>,
  () => Promise<{ default: Record<string, unknown> }>
> = {
  zh: () => import('../../shared/i18n/pelago-zh.json'),
  'zh-Hant': () => import('../../shared/i18n/pelago-zh-Hant.json')
}
const LAZY_PELAGO_OVERLAY_MAP = new Map<
  string,
  () => Promise<{ default: Record<string, unknown> }>
>(Object.entries(LAZY_PELAGO_OVERLAY_LOADERS))

const inFlightCatalogLoads = new Map<string, Promise<Record<string, unknown>>>()

// Merge base catalog and Pelago overlay atomically before i18next installs the bundle, eliminating concurrent load races.
function loadMergedMainCatalog(language: string): Promise<Record<string, unknown>> | undefined {
  const baseLoader = LAZY_LOCALE_LOADER_MAP.get(language)
  if (!baseLoader) {
    return undefined
  }
  const existing = inFlightCatalogLoads.get(language)
  if (existing) {
    return existing
  }
  const overlayLoader = LAZY_PELAGO_OVERLAY_MAP.get(language)
  const load = Promise.all([
    baseLoader().then((mod) => mod.default),
    overlayLoader ? overlayLoader().then((mod) => mod.default) : Promise.resolve(undefined)
  ])
    .then(([base, overlay]) => mergeLocaleCatalogWithOverlay(base, overlay))
    .finally(() => {
      if (inFlightCatalogLoads.get(language) === load) {
        inFlightCatalogLoads.delete(language)
      }
    })
  inFlightCatalogLoads.set(language, load)
  return load
}

// Initializes synchronously, so startup dialogs can translate before settings load.
const orcaI18n = createOrcaI18n({
  loadCatalog: loadMergedMainCatalog,
  englishResources: {}
})

export const mainI18n: I18nInstance = orcaI18n.i18n
applyPelagoLocaleOverlayData(mainI18n, DEFAULT_UI_LOCALE, pelagoEnOverlay)
export const translateMain = orcaI18n.translate
export const setMainPluginLanguagePacks = orcaI18n.setPluginLanguagePacks

export function getMainSystemLocale(): string {
  return getSystemLanguageDetection()?.locale ?? DEFAULT_UI_LOCALE
}

export async function setMainUiLanguage(language: UiLanguage): Promise<string> {
  const request = ++languageGeneration
  const locale = orcaI18n.resolveResourceLanguage(
    resolveBundledUiLocale(
      language,
      language === UI_LANGUAGE_SYSTEM ? getMainSystemLocale() : DEFAULT_UI_LOCALE
    )
  )
  // Await any in-flight merged load even if i18next already recorded the locale in options.preload.
  const pending = inFlightCatalogLoads.get(locale)
  if (pending) {
    await pending
  }
  if (mainI18n.language !== locale) {
    await mainI18n.loadLanguages(locale)
    const afterLoadPending = inFlightCatalogLoads.get(locale)
    if (afterLoadPending) {
      await afterLoadPending
    }
    if (request !== languageGeneration) {
      return mainI18n.language
    }
    await mainI18n.changeLanguage(locale)
  }
  return locale
}

/** Startup failures can show dialogs before settings load; use the system language until then. */
export async function prepareEarlyMainUiLanguage(): Promise<void> {
  if (languageGeneration > 0) {
    return
  }
  try {
    await setMainUiLanguage(UI_LANGUAGE_SYSTEM)
  } catch (error) {
    console.warn('[i18n] Could not localize early startup dialogs:', error)
  }
}
