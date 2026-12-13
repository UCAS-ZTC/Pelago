import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createOrcaI18n } from './orca-i18n-instance'
import { sanitizePelagoBrandCopy, sanitizePelagoLocaleCatalog } from './pelago-brand-copy'
import { mergeLocaleCatalogWithOverlay } from './pelago-locale-overlay-apply'
import pelagoEn from './pelago-en.json'
import pelagoZh from './pelago-zh.json'
import pelagoZhHant from './pelago-zh-Hant.json'

function readJsonRelative(relPath: string): Record<string, unknown> {
  const url = new URL(relPath, import.meta.url)
  return JSON.parse(readFileSync(url, 'utf8')) as Record<string, unknown>
}

function collectCapitalizedOrcaStrings(
  obj: Record<string, unknown>,
  prefix = '',
  out: string[] = []
): string[] {
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') {
      if (value.includes('Orca')) {
        out.push(`${full}: ${value}`)
      }
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      collectCapitalizedOrcaStrings(value as Record<string, unknown>, full, out)
    }
  }
  return out
}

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
      '../../renderer/src/i18n/locales/zh-Hant.json'
    ]
    for (const relPath of bundledCatalogPaths) {
      const sanitized = sanitizePelagoLocaleCatalog(readJsonRelative(relPath))
      expect(collectCapitalizedOrcaStrings(sanitized)).toEqual([])
    }
    for (const overlay of [pelagoEn, pelagoZh, pelagoZhHant]) {
      expect(collectCapitalizedOrcaStrings(overlay as Record<string, unknown>)).toEqual([])
    }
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
