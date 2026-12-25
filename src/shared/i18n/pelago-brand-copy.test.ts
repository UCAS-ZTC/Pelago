import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createOrcaI18n } from './orca-i18n-instance'
import {
  sanitizePelagoBrandCopy,
  sanitizePelagoLocaleCatalog,
  sanitizePelagoTranslateOptions,
  sanitizePelagoUserText
} from './pelago-brand-copy'
import { mergeLocaleCatalogWithOverlay } from './pelago-locale-overlay-apply'
import pelagoEn from './pelago-en.json'
import pelagoZh from './pelago-zh.json'
import pelagoZhHant from './pelago-zh-Hant.json'

function readJsonRelative(relPath: string): Record<string, unknown> {
  const url = new URL(relPath, import.meta.url)
  return JSON.parse(readFileSync(url, 'utf8')) as Record<string, unknown>
}

function flattenCatalogStrings(
  obj: Record<string, unknown>,
  prefix = '',
  out: [string, string][] = []
): [string, string][] {
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') {
      out.push([full, value])
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenCatalogStrings(value as Record<string, unknown>, full, out)
    }
  }
  return out
}

const ALLOWED_TECHNICAL_ORCA_MENTION_KEYS = new Set(['bots.linear.howToAsk'])

function collectCapitalizedOrcaStrings(obj: Record<string, unknown>): string[] {
  return flattenCatalogStrings(obj)
    .filter(
      ([full, value]) => value.includes('Orca') && !ALLOWED_TECHNICAL_ORCA_MENTION_KEYS.has(full)
    )
    .map(([full, value]) => `${full}: ${value}`)
}

const UPSTREAM_DISCLOSURE_URL_ALLOWLIST = new Set([
  'auto.components.settings.orcaAccount.signedOut',
  'auto.components.settings.orcaAccount.description',
  'auto.components.settings.orcaAccount.searchDescription',
  'pelago.account.compatTitle',
  'pelago.account.compatBody',
  'pelago.feedback.description',
  'pelago.crashReport.localOnlyNote'
])

const LEAKED_UPSTREAM_URL_RE =
  /app\.orca\.dev|orca\.dev|onorca\.dev|stablyai\/orca|orca_build|example\.com\/orca|orca-notes/i

describe('sanitizePelagoBrandCopy', () => {
  it('replaces standalone Orca brand references while preserving technical tokens', () => {
    expect(sanitizePelagoBrandCopy('Orca 无法连接到智能体。你的消息未发送')).toBe(
      'Pelago 无法连接到智能体。你的消息未发送'
    )
    expect(sanitizePelagoBrandCopy("Orca's workspace and non-Orca tools")).toBe(
      "Pelago's workspace and non-Pelago tools"
    )
    expect(sanitizePelagoBrandCopy('Edit Orca.yaml or ~/.orca/config.json with ORCA_ENV=1')).toBe(
      'Edit orca.yaml or ~/.orca/config.json with ORCA_ENV=1'
    )
    expect(sanitizePelagoBrandCopy('Open orca://open and https://example.com/Orca/docs')).toBe(
      'Open orca://open and https://example.com/Orca/docs'
    )
    expect(sanitizePelagoBrandCopy('orca.yaml and orcad stay intact')).toBe(
      'orca.yaml and orcad stay intact'
    )
    // Preserve Windows app-data paths and preserved binary/bundle filenames.
    expect(sanitizePelagoBrandCopy('Check %APPDATA%\\Orca\\config and Orca.exe or Orca.app')).toBe(
      'Check %APPDATA%\\Orca\\config and Orca.exe or Orca.app'
    )
    // Rewrite German genitive "Orcas" while keeping filename extensions intact.
    expect(sanitizePelagoBrandCopy('Öffne in Orcas Browser (Orcas.exe)')).toBe(
      'Öffne in Pelagos Browser (Orcas.exe)'
    )
    // Preserve Linear actor mention handle (@Orca) and avoid regex lookbehind for iOS 15.1 mobile-web compatibility.
    expect(sanitizePelagoBrandCopy('Mention @Orca helper in Orca')).toBe(
      'Mention @Orca helper in Pelago'
    )
    const sanitizerSource = readFileSync(new URL('./pelago-brand-copy.ts', import.meta.url), 'utf8')
    const maskSource = readFileSync(new URL('./pelago-brand-span-mask.ts', import.meta.url), 'utf8')
    expect(sanitizerSource).not.toContain('(?<')
    expect(maskSource).not.toContain('(?<')
    // Model routing terminology and optional CLI command pass preserve protected tokens.
    expect(
      sanitizePelagoUserText(
        'Orca Model Fabric and local Magpie with magpie/copilot/gpt-4o via orca status',
        { cliCommand: 'pelago', knownCliRoots: new Set(['status']) }
      )
    ).toBe(
      'Pelago Model Routing Center and Model Routing Center (Local) with magpie/copilot/gpt-4o via pelago status'
    )
    // Helper sanitizes defaultValue* options without mutating input objects or interpolation params.
    const opts = { defaultValue_one: '1 Orca item', host: 'Orca-Host' }
    const sanitizedOpts = sanitizePelagoTranslateOptions(opts)
    expect(sanitizedOpts).toEqual({ defaultValue_one: '1 Pelago item', host: 'Orca-Host' })
    expect(opts.defaultValue_one).toBe('1 Orca item')
  })

  it('blocks prototype pollution keys in catalog sanitizer and overlay merger', () => {
    const poisoned = JSON.parse('{"__proto__":{"polluted":"Orca"},"safe":"Orca ready"}') as Record<
      string,
      unknown
    >
    const sanitized = sanitizePelagoLocaleCatalog(poisoned)
    expect(sanitized.safe).toBe('Pelago ready')
    expect(Object.hasOwn(sanitized, '__proto__')).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    const merged = mergeLocaleCatalogWithOverlay({ safe: 'Orca base' }, poisoned)
    expect(merged.safe).toBe('Pelago ready')
    expect(Object.hasOwn(merged, '__proto__')).toBe(false)
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()

    // Deeply nested objects beyond max recursion depth must fail closed rather than pass raw __proto__ through.
    let deep: Record<string, unknown> = JSON.parse('{"__proto__":{"deepPolluted":1},"v":"Orca"}')
    for (let i = 0; i < 20; i += 1) {
      deep = { nested: deep }
    }
    const sanitizedDeep = sanitizePelagoLocaleCatalog(deep)
    let cursor: unknown = sanitizedDeep
    for (let i = 0; i < 16; i += 1) {
      cursor = (cursor as Record<string, unknown>).nested
    }
    expect(cursor).toEqual({})
  })

  it('reduces capitalized Orca occurrences to zero across every bundled catalog and Pelago overlay', () => {
    const bundledCatalogPaths = [
      '../../renderer/src/i18n/locales/en.json',
      '../../renderer/src/i18n/en-runtime-required.json',
      '../../renderer/src/i18n/locales/zh.json',
      '../../renderer/src/i18n/locales/zh-Hant.json',
      '../../renderer/src/i18n/locales/de.json'
    ]
    for (const relPath of bundledCatalogPaths) {
      const sanitized = sanitizePelagoLocaleCatalog(readJsonRelative(relPath))
      expect(collectCapitalizedOrcaStrings(sanitized)).toEqual([])
    }
    for (const overlay of [pelagoEn, pelagoZh, pelagoZhHant]) {
      expect(collectCapitalizedOrcaStrings(overlay as Record<string, unknown>)).toEqual([])
      // Guard against accidental flat dotted root keys in Pelago overlays.
      expect(Object.keys(overlay).filter((key) => key.includes('.'))).toEqual([])
    }
  })

  it('prevents leaked upstream URLs, typos, and overlay parity drift across en, zh, and zh-Hant', () => {
    const mergedPairs: [string, string, Record<string, unknown>][] = [
      ['en', '../../renderer/src/i18n/locales/en.json', pelagoEn as Record<string, unknown>],
      ['zh', '../../renderer/src/i18n/locales/zh.json', pelagoZh as Record<string, unknown>],
      [
        'zh-Hant',
        '../../renderer/src/i18n/locales/zh-Hant.json',
        pelagoZhHant as Record<string, unknown>
      ]
    ]

    for (const [locale, basePath, overlay] of mergedPairs) {
      const merged = mergeLocaleCatalogWithOverlay(readJsonRelative(basePath), overlay)
      const entries = flattenCatalogStrings(merged)

      // Zero app.orca.dev URLs anywhere in any merged catalog.
      const appOrcaDevLeaks = entries
        .filter(([, value]) => /app\.orca\.dev/i.test(value))
        .map(([key, value]) => `${locale}:${key} => ${value}`)
      expect(appOrcaDevLeaks).toEqual([])

      // Zero upstream brand URLs outside the explicit honest disclosure/reassurance allowlist.
      const leakedUrls = entries
        .filter(
          ([key, value]) =>
            LEAKED_UPSTREAM_URL_RE.test(value) && !UPSTREAM_DISCLOSURE_URL_ALLOWLIST.has(key)
        )
        .map(([key, value]) => `${locale}:${key} => ${value}`)
      expect(leakedUrls).toEqual([])

      // Zero duplicated-character "已已" typos.
      const typoHits = entries
        .filter(([, value]) => value.includes('已已'))
        .map(([key, value]) => `${locale}:${key} => ${value}`)
      expect(typoHits).toEqual([])
    }

    const zhOverlayKeys = flattenCatalogStrings(pelagoZh as Record<string, unknown>)
      .map(([key]) => key)
      .sort()
    const zhHantOverlayKeys = flattenCatalogStrings(pelagoZhHant as Record<string, unknown>)
      .map(([key]) => key)
      .sort()
    expect(zhOverlayKeys).toEqual(zhHantOverlayKeys)
  })

  it('sanitizes templates and English fallbacks before interpolation without mutating user values', async () => {
    const i18n = createOrcaI18n({
      englishResources: {
        greeting: 'Orca opened {{repoName}}'
      },
      loadCatalog: (locale) =>
        locale === 'zh' ? Promise.resolve({ status: 'Orca 无法连接 {{agentName}}' }) : undefined
    })

    expect(i18n.translate('greeting', 'Fallback', { repoName: 'Orca-Repo' })).toBe(
      'Pelago opened Orca-Repo'
    )
    expect(
      i18n.translate('missing.key', "Orca couldn't reach {{agentName}}", {
        agentName: 'Orca Helper'
      })
    ).toBe("Pelago couldn't reach Orca Helper")
    expect(
      i18n.translate('missing.plural', 'Orca item', {
        count: 0,
        defaultValue: 'Orca fallback',
        defaultValue_zero: 'No Orca items',
        defaultValue_one: '1 Orca item',
        defaultValue_other: '{{count}} Orca items'
      })
    ).toBe('No Pelago items')

    await i18n.i18n.changeLanguage('zh')
    expect(i18n.translate('status', 'Fallback', { agentName: 'Orca Bot' })).toBe(
      'Pelago 无法连接 Orca Bot'
    )
  })
})
