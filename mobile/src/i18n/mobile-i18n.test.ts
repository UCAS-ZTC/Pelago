import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SupportedUiLocale } from '../../../src/shared/i18n/ui-locale'
import { sanitizePelagoLocaleCatalog } from '../../../src/shared/i18n/pelago-brand-copy'

type CatalogLocale = Exclude<SupportedUiLocale, 'en'>
type ArrivalListener = (locale: CatalogLocale, catalog: Record<string, unknown>) => void

const { arrivalListeners } = vi.hoisted(() => ({
  arrivalListeners: new Set<ArrivalListener>()
}))

function readJsonRelative(relPath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(relPath, import.meta.url), 'utf8')) as Record<
    string,
    unknown
  >
}

vi.mock('./locale-catalog-imports', () => ({
  importLocaleCatalog: async (locale: CatalogLocale) =>
    readJsonRelative(`./locales/${locale}.json`),
  onLocaleCatalogArrival: (listener: ArrivalListener) => {
    arrivalListeners.add(listener)
    return () => {
      arrivalListeners.delete(listener)
    }
  }
}))

import { activateMobileUiLocale, getMobileUiLocale, translate } from './mobile-i18n'

const ALLOWED_TECHNICAL_ORCA_MENTION_KEYS = new Set([
  'bots.linear.howToAsk',
  'bots.linear.howToAskPlain'
])

function collectCapitalizedOrcaStrings(
  obj: Record<string, unknown>,
  prefix = '',
  out: string[] = []
): string[] {
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') {
      if (value.includes('Orca') && !ALLOWED_TECHNICAL_ORCA_MENTION_KEYS.has(full)) {
        out.push(`${full}: ${value}`)
      }
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      collectCapitalizedOrcaStrings(value as Record<string, unknown>, full, out)
    }
  }
  return out
}

afterEach(async () => {
  await activateMobileUiLocale('en')
})

describe('mobile-i18n', () => {
  it("picks a missing key's English default by the English plural rule in another language", async () => {
    await activateMobileUiLocale('ru')
    expect(getMobileUiLocale()).toBe('ru')
    const lines = (count: number): string =>
      translate('test.missingPlural', '{{count}} lines', {
        count,
        defaultValue_one: '{{count}} line'
      })
    expect(lines(1)).toBe('1 line')
    // 21 is "one" in Russian.
    expect(lines(21)).toBe('21 lines')
  })

  it('sanitizes English runtime-required resources and inline fallbacks without mutating interpolated values', () => {
    expect(translate('accounts.hostSignIn.errors.noPrompt', 'Fallback')).toContain(
      'Update Pelago on the server'
    )
    expect(translate('accounts.hostSignIn.errors.noPrompt', 'Fallback')).not.toContain('Orca')

    expect(translate('test.inlineFallback', 'Update Orca on {{host}}', { host: 'Orca-Box' })).toBe(
      'Update Pelago on Orca-Box'
    )
    expect(
      translate('test.inlinePlural', '{{count}} Orca sessions', {
        count: 1,
        defaultValue_one: '{{count}} Orca session'
      })
    ).toBe('1 Pelago session')
  })

  it('sanitizes dynamically loaded zh, zh-Hant, and live-arriving mobile catalogs to Pelago', async () => {
    await activateMobileUiLocale('zh')
    expect(getMobileUiLocale()).toBe('zh')
    const zhTitle = translate(
      'components.protocolBlockScreen.updateMobileTitle',
      'Update Orca Mobile'
    )
    expect(zhTitle).toContain('Pelago')
    expect(zhTitle).not.toContain('Orca')

    await activateMobileUiLocale('zh-Hant')
    expect(getMobileUiLocale()).toBe('zh-Hant')
    const zhHantTitle = translate(
      'components.protocolBlockScreen.updateMobileTitle',
      'Update Orca Mobile'
    )
    expect(zhHantTitle).toContain('Pelago')
    expect(zhHantTitle).not.toContain('Orca')

    for (const listener of arrivalListeners) {
      listener('zh', { liveArrival: { banner: 'Orca 移动端已更新' } })
    }
    await activateMobileUiLocale('zh')
    expect(translate('liveArrival.banner', 'Fallback')).toBe('Pelago 移动端已更新')
  })

  it('eliminates capitalized Orca across all bundled mobile locale JSON catalogs', () => {
    for (const relPath of [
      './en-runtime-required.json',
      './locales/en.json',
      './locales/zh.json',
      './locales/zh-Hant.json',
      './locales/de.json'
    ]) {
      const sanitized = sanitizePelagoLocaleCatalog(readJsonRelative(relPath))
      expect(collectCapitalizedOrcaStrings(sanitized)).toEqual([])
    }
  })
})
