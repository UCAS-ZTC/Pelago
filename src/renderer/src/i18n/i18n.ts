import type { TOptions } from 'i18next'
import { initReactI18next } from 'react-i18next'

import enRuntimeRequired from './en-runtime-required.json'
import zhCatalogUrl from './locales/zh.json?url'
import zhHantCatalogUrl from './locales/zh-Hant.json?url'
import pelagoEnOverlayUrl from '../../../shared/i18n/pelago-en.json?url'
import pelagoZhOverlayUrl from '../../../shared/i18n/pelago-zh.json?url'
import pelagoZhHantOverlayUrl from '../../../shared/i18n/pelago-zh-Hant.json?url'
import {
  advanceTranslationResourceVersion,
  getTranslationResourceVersion
} from './translation-resource-version'
import { resolveUiLocale } from './supported-languages'
import { DEFAULT_UI_LOCALE, type PelagoBundledUiLocale } from '../../../shared/i18n/ui-locale'
import type { UiLanguage } from '../../../shared/i18n/ui-language'
import type { PluginLanguagePackRegistration } from '../../../shared/plugins/artifacts/plugin-language-pack-artifact'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import { supportedIntlLocale } from './intl-locale-support'
import { createOrcaI18n } from '../../../shared/i18n/orca-i18n-instance'
import {
  isPlainCatalogRecord,
  sanitizePelagoLocaleCatalog
} from '../../../shared/i18n/pelago-brand-copy'
import {
  applyPelagoLocaleOverlayData,
  hasPelagoLocaleOverlayApplied
} from '../../../shared/i18n/pelago-locale-overlay-apply'

// Fetch catalogs as data: Chromium caches rejected module imports for the document's lifetime.
const NON_DEFAULT_LOCALE_URLS: Record<Exclude<PelagoBundledUiLocale, 'en'>, string> = {
  zh: zhCatalogUrl,
  'zh-Hant': zhHantCatalogUrl
}

const PELAGO_OVERLAY_URLS: Record<PelagoBundledUiLocale, string> = {
  en: pelagoEnOverlayUrl,
  zh: pelagoZhOverlayUrl,
  'zh-Hant': pelagoZhHantOverlayUrl
}

const LOCALE_CATALOG_URLS = new Map<string, string>(Object.entries(NON_DEFAULT_LOCALE_URLS))
const PELAGO_OVERLAY_URL_MAP = new Map<string, string>(Object.entries(PELAGO_OVERLAY_URLS))

// Minimal English boot brand strings so frame 0 renders Pelago while the full overlay JSON loads asynchronously.
const PELAGO_EN_BOOT_RESOURCES: Record<string, unknown> = {
  auto: { App: { '5096cbbc86': 'Pelago' } },
  ztc: { brand: { name: 'Pelago' } }
}

// Built-in catalogs ship every CLDR plural form (sync:localization-catalog), so they load as-is.
async function fetchLocaleCatalog(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, { cache: 'no-cache' })
  if (!response.ok) {
    throw new Error(`Language catalog request failed: ${response.status}`)
  }
  const parsed: unknown = await response.json()
  if (!isPlainCatalogRecord(parsed)) {
    throw new Error('Language catalog payload must be a plain JSON object')
  }
  return parsed
}

// The provider, onboarding switcher and backend can ask for one locale at once; share the fetch.
const catalogRequests = new Map<string, Promise<Record<string, unknown>>>()
const overlayRequests = new Map<string, Promise<Record<string, unknown>>>()
// Track base catalogs explicitly so a partial overlay can never masquerade as a loaded base bundle.
const loadedBaseLocales = new Set<string>([DEFAULT_UI_LOCALE])

/** Undefined for English and unknown locales, which need no catalog load. */
function loadLocaleCatalog(language: string): Promise<Record<string, unknown>> | undefined {
  const pending = catalogRequests.get(language)
  const url = LOCALE_CATALOG_URLS.get(language)
  if (pending || !url) {
    return pending
  }
  const request = fetchLocaleCatalog(url).finally(() => {
    if (catalogRequests.get(language) === request) {
      catalogRequests.delete(language)
    }
  })
  catalogRequests.set(language, request)
  return request
}

function installBaseLocaleCatalog(locale: string, catalog: Record<string, unknown>): void {
  if (loadedBaseLocales.has(locale)) {
    return
  }
  const hasExistingBundle = i18n.hasResourceBundle(locale, 'translation')
  i18n.addResourceBundle(
    locale,
    'translation',
    sanitizePelagoLocaleCatalog(catalog),
    hasExistingBundle,
    false,
    hasExistingBundle ? undefined : { skipCopy: true }
  )
  loadedBaseLocales.add(locale)
}

function fetchPelagoOverlayCatalog(language: string): Promise<Record<string, unknown>> | undefined {
  if (hasPelagoLocaleOverlayApplied(i18n, language)) {
    return undefined
  }
  const pending = overlayRequests.get(language)
  const url = PELAGO_OVERLAY_URL_MAP.get(language)
  if (pending || !url) {
    return pending
  }
  const request = fetchLocaleCatalog(url).finally(() => {
    if (overlayRequests.get(language) === request) {
      overlayRequests.delete(language)
    }
  })
  overlayRequests.set(language, request)
  return request
}

const orcaI18n = createOrcaI18n({
  loadCatalog: (language) => {
    if (loadedBaseLocales.has(language)) {
      return undefined
    }
    const baseRequest = loadLocaleCatalog(language)
    if (!baseRequest) {
      return undefined
    }
    const overlayRequest = fetchPelagoOverlayCatalog(language)?.catch(() => undefined)
    return baseRequest.then((catalog) => {
      installBaseLocaleCatalog(language, catalog)
      if (overlayRequest) {
        void overlayRequest.then((overlay) => {
          if (overlay) {
            applyPelagoLocaleOverlayData(i18n, language, overlay)
          }
        })
      }
      // Base is already installed via installBaseLocaleCatalog; return {} so i18next's shallow
      // backend addResourceBundle spread cannot clobber Pelago overlay namespaces.
      return {}
    })
  },
  // Inline defaults cover most English; sync:localization-runtime-catalog retains plural/dynamic/edited entries. en.json remains the translator source for lazy catalogs.
  englishResources: enRuntimeRequired,
  modules: [initReactI18next],
  initOptions: { react: { useSuspense: false } }
})

export const i18n = orcaI18n.i18n
i18n.addResourceBundle(DEFAULT_UI_LOCALE, 'translation', PELAGO_EN_BOOT_RESOURCES, true, true)

// Plugin packs can replace translations without changing the active language.
i18n.store.on('added', advanceTranslationResourceVersion)
i18n.store.on('removed', advanceTranslationResourceVersion)
i18n.on('languageChanged', advanceTranslationResourceVersion)

// Re-rendered chrome resolves hundreds of option-free strings per workspace switch; they only change with language or resources.
const PLAIN_TRANSLATION_CACHE_LIMIT = 5000
const plainTranslationCache = new Map<string, string>()
let plainTranslationCacheScope = ''

// translate() reads only the active language and its fallbacks, so bundles added for other
// languages (catalog prefetch, plugin packs) must not re-render every useTranslate() consumer.
let activeResourceVersion = 0
const translationScopeListeners = new Set<() => void>()
const notifyTranslationScope = (): void => {
  for (const listener of translationScopeListeners) {
    listener()
  }
}
const onBundleChange = (language: string): void => {
  if (language === i18n.language || i18n.languages?.includes(language)) {
    activeResourceVersion += 1
    notifyTranslationScope()
  }
}
i18n.store.on('added', onBundleChange)
i18n.store.on('removed', onBundleChange)
// The language is part of the scope itself, so re-selecting the same one changes nothing.
i18n.on('languageChanged', (lng: string) => {
  // Never install an overlay on top of an unloaded base catalog; loadRendererUiLanguage owns base+overlay pairing.
  if (loadedBaseLocales.has(lng)) {
    void fetchPelagoOverlayCatalog(lng)
      ?.then((overlay) => applyPelagoLocaleOverlayData(i18n, lng, overlay))
      .catch(() => {})
  }
  notifyTranslationScope()
})

/** Changes exactly when translate() results can change: init, active language or its resources. */
export function getTranslationScope(): string {
  return `${i18n.isInitialized}\0${i18n.language}\0${activeResourceVersion}`
}

export function subscribeTranslationScope(listener: () => void): () => void {
  translationScopeListeners.add(listener)
  return () => {
    translationScopeListeners.delete(listener)
  }
}

export function translate(key: string, fallback: string, options?: TOptions): string {
  if (options !== undefined) {
    return orcaI18n.translate(key, fallback, options)
  }
  const scope = `${i18n.isInitialized}\0${i18n.language}\0${getTranslationResourceVersion()}`
  if (
    scope !== plainTranslationCacheScope ||
    plainTranslationCache.size >= PLAIN_TRANSLATION_CACHE_LIMIT
  ) {
    plainTranslationCache.clear()
    plainTranslationCacheScope = scope
  }
  const cacheKey = `${key}\0${fallback}`
  const cached = plainTranslationCache.get(cacheKey)
  if (cached !== undefined) {
    return cached
  }
  const value = orcaI18n.translate(key, fallback)
  plainTranslationCache.set(cacheKey, value)
  return value
}

export class RendererLanguageLoadError extends Error {
  constructor(readonly completion: Promise<string>) {
    super('Language catalog unavailable')
  }
}

export async function loadRendererUiLanguage(language: UiLanguage): Promise<string> {
  const locale = orcaI18n.resolveResourceLanguage(resolveUiLocale(language))
  // Warm English Pelago brand overrides in the background so fallback keys never show unbranded copy.
  if (locale !== DEFAULT_UI_LOCALE && !hasPelagoLocaleOverlayApplied(i18n, DEFAULT_UI_LOCALE)) {
    void fetchPelagoOverlayCatalog(DEFAULT_UI_LOCALE)
      ?.then((enOverlay) => applyPelagoLocaleOverlayData(i18n, DEFAULT_UI_LOCALE, enOverlay))
      .catch(() => {})
  }
  const request = loadedBaseLocales.has(locale) ? undefined : loadLocaleCatalog(locale)
  // Fetch overlay JSON in parallel without mutating i18n until the base catalog is installed.
  const rawOverlayRequest = fetchPelagoOverlayCatalog(locale)
  const overlayRequest = rawOverlayRequest?.catch(() => undefined)
  if (request) {
    const baseCompletion = request.then((catalog) => {
      installBaseLocaleCatalog(locale, catalog)
      return locale
    })
    // Chain overlay onto baseCompletion so a stalled overlay never fails base zh/zh-Hant loading.
    const applyOverlayAfterBase = overlayRequest
      ? baseCompletion
          .then(() => overlayRequest)
          .then((overlay) => {
            if (overlay) {
              applyPelagoLocaleOverlayData(i18n, locale, overlay)
            }
            return overlay
          })
          .catch(() => undefined)
      : undefined
    const loadedLocale = await withTimeout<string | null>(baseCompletion, 5000, null)
    if (loadedLocale === null) {
      // A retry after a timeout must start fresh requests instead of joining stalled ones.
      if (catalogRequests.get(locale) === request) {
        catalogRequests.delete(locale)
      }
      if (rawOverlayRequest && overlayRequests.get(locale) === rawOverlayRequest) {
        overlayRequests.delete(locale)
      }
      throw new RendererLanguageLoadError(baseCompletion)
    }
    if (applyOverlayAfterBase) {
      const resolvedOverlay = await withTimeout<Record<string, unknown> | undefined | null>(
        applyOverlayAfterBase,
        2500,
        null
      )
      if (
        resolvedOverlay === null &&
        rawOverlayRequest &&
        overlayRequests.get(locale) === rawOverlayRequest
      ) {
        overlayRequests.delete(locale)
      }
    }
  } else if (overlayRequest) {
    // Always apply the overlay once resolved, even if it completes after the initial 5s wait.
    const applyOverlay = overlayRequest.then((overlay) => {
      if (overlay) {
        applyPelagoLocaleOverlayData(i18n, locale, overlay)
      }
      return overlay
    })
    const resolved = await withTimeout<Record<string, unknown> | undefined | null>(
      applyOverlay,
      5000,
      null
    )
    if (
      resolved === null &&
      rawOverlayRequest &&
      overlayRequests.get(locale) === rawOverlayRequest
    ) {
      overlayRequests.delete(locale)
    }
  }
  return locale
}

/** Test entry point: load the locale catalog, then switch the renderer language. */
export async function setRendererUiLanguage(language: UiLanguage): Promise<void> {
  const locale = await loadRendererUiLanguage(language)
  if (i18n.language !== locale) {
    await i18n.changeLanguage(locale)
  }
}

/** Resolve an Intl-compatible BCP-47 tag: plugin pack resources use the pack’s declared tag, then the default locale. */
export function getIntlLocale(): string {
  const active = i18n.language
  const pack = orcaI18n.getPluginLanguagePacks().find((entry) => entry.resourceLanguage === active)
  return supportedIntlLocale(pack?.locale ?? active, Intl.DateTimeFormat)
}

/** getIntlLocale() for values inside `key`'s copy; English when that copy falls back to English. */
export function getIntlLocaleForCopy(key: string): string {
  const copy = i18n.getResource(i18n.language, 'translation', key)
  return typeof copy === 'string' && copy !== '' ? getIntlLocale() : DEFAULT_UI_LOCALE
}

export function setRendererPluginLanguagePacks(
  packs: readonly PluginLanguagePackRegistration[]
): void {
  orcaI18n.setPluginLanguagePacks(packs)
}
