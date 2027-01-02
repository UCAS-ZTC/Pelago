import { readFileSync } from 'node:fs'
import i18next from 'i18next'
import { describe, expect, it } from 'vitest'
import { pluginHostVersion } from '../plugins/installation/plugin-host-version'
import { PELAGO_UPSTREAM_ORCA_VERSION } from '../updater/ztc-release-repo'
import { applyPelagoLocaleOverlay } from './pelago-locale-overlay'
import { mergeLocaleCatalogWithOverlay } from './pelago-locale-overlay-apply'
import pelagoEn from './pelago-en.json'
import pelagoZhHant from './pelago-zh-Hant.json'
import pelagoZh from './pelago-zh.json'

function readJsonRelative(relPath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(relPath, import.meta.url), 'utf8')) as Record<
    string,
    unknown
  >
}

function collectLeafValues(
  obj: Record<string, unknown>,
  prefix = '',
  out: Record<string, string> = {}
): Record<string, string> {
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      collectLeafValues(value as Record<string, unknown>, full, out)
    } else {
      out[full] = String(value)
    }
  }
  return out
}

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = []
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      keys.push(...collectLeafKeys(value as Record<string, unknown>, full))
    } else {
      keys.push(full)
    }
  }
  return keys.toSorted()
}

describe('applyPelagoLocaleOverlay', () => {
  it('merges Simplified Chinese Pelago keys without clobbering upstream keys', async () => {
    const instance = i18next.createInstance()
    await instance.init({
      lng: 'zh',
      resources: {
        zh: {
          translation: {
            upstream: { keepMe: '保留上游词条' }
          }
        }
      }
    })

    applyPelagoLocaleOverlay(instance, 'zh')

    expect(instance.t('upstream.keepMe')).toBe('保留上游词条')
    expect(instance.t('ztc.commandCenter.title')).toBe('指挥中心')
    expect(instance.t('ztc.shared.loadFailed')).toBe('没能加载此页。')
    expect(instance.t('ztc.events.editor.triggerLabels.delegation.failed')).toBe('下级任务执行失败')
    expect(instance.t('pelago.desk.sessionMenuLabel')).toBe('员工的对话')
    expect(instance.t('pelago.desk.tabOverview')).toBe('档案')
    expect(instance.t('bots.chat.mentionPlaceholder')).toBe(
      '下达指令，@ 提及同事或文件，/ 使用命令'
    )
    expect(instance.t('settings.general.about.version', { version: '0.0.1' })).toBe('Pelago v0.0.1')
    expect(instance.t('ztc.about.attribution')).toBe('MIT 协议开源 · UCAS-ZTC/Pelago')
  })

  it('maintains 100% Traditional Chinese key parity with Simplified Chinese without mixing scripts', async () => {
    const zhKeys = collectLeafKeys(pelagoZh)
    const zhHantKeys = collectLeafKeys(pelagoZhHant)
    expect(zhHantKeys).toEqual(zhKeys)

    const instance = i18next.createInstance()
    await instance.init({
      lng: 'zh-Hant',
      resources: {
        'zh-Hant': {
          translation: {
            upstream: { keepMe: '保留上游詞條' }
          }
        }
      }
    })

    applyPelagoLocaleOverlay(instance, 'zh-Hant')

    expect(instance.t('upstream.keepMe')).toBe('保留上游詞條')
    expect(instance.t('ztc.commandCenter.title')).toBe('指揮中心')
    expect(instance.t('ztc.shared.loadFailed')).toBe('沒能載入此頁。')
    expect(instance.t('ztc.cards.time.justNow')).toBe('剛剛')
    expect(instance.t('ztc.org.policy.shortBalanced')).toBe('重要事項先問')
    expect(instance.t('settings.general.about.version', { version: '0.0.1' })).toBe('Pelago v0.0.1')
    expect(instance.t('ztc.about.attribution')).toBe('MIT 協議開源 · UCAS-ZTC/Pelago')
  })

  it('keeps identical interpolation placeholders between Simplified and Traditional Chinese', () => {
    const walk = (obj: Record<string, unknown>, prefix = '', out: Record<string, string> = {}) => {
      for (const [k, v] of Object.entries(obj)) {
        const full = prefix ? `${prefix}.${k}` : k
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          walk(v as Record<string, unknown>, full, out)
        } else {
          out[full] = String(v)
        }
      }
      return out
    }
    const placeholders = (text: string) =>
      [...text.matchAll(/\{\{[^}]+\}\}/g)].map((m) => m[0]).toSorted()
    const zhMap = walk(pelagoZh)
    const zhtMap = walk(pelagoZhHant)
    const mismatched = Object.keys(zhMap).filter(
      (k) => placeholders(zhMap[k]).join(',') !== placeholders(zhtMap[k]).join(',')
    )
    expect(mismatched).toEqual([])
  })

  it('keeps plugin host compatibility anchored to upstream Orca base for 0.x Pelago builds', () => {
    expect(pluginHostVersion('0.0.1')).toBe(PELAGO_UPSTREAM_ORCA_VERSION)
    expect(pluginHostVersion('0.0.2')).toBe(PELAGO_UPSTREAM_ORCA_VERSION)
    expect(pluginHostVersion('0.0.3')).toBe(PELAGO_UPSTREAM_ORCA_VERSION)
    expect(pluginHostVersion('0.0.4')).toBe(PELAGO_UPSTREAM_ORCA_VERSION)
    expect(pluginHostVersion('0.0.5')).toBe(PELAGO_UPSTREAM_ORCA_VERSION)
    expect(pluginHostVersion('0.1.0')).toBe(PELAGO_UPSTREAM_ORCA_VERSION)
  })

  it('applies English brand overlay idempotently without clobbering upstream keys', async () => {
    const instance = i18next.createInstance()
    await instance.init({
      lng: 'en',
      resources: { en: { translation: { upstream: { keepMe: 'Keep upstream' } } } }
    })

    applyPelagoLocaleOverlay(instance, 'en')
    applyPelagoLocaleOverlay(instance, 'en')
    expect(instance.t('upstream.keepMe')).toBe('Keep upstream')
    expect(instance.t('auto.App.5096cbbc86')).toBe('Pelago')
    expect(instance.t('tray.openOrca')).toBe('Open Pelago')
    expect(instance.t('settings.general.about.version', { version: '0.0.5' })).toBe('Pelago v0.0.5')
    expect(instance.t('pelago.desk.tabOverview')).toBe('Profile')
    expect(instance.t('bots.chat.mentionPlaceholder')).toBe(
      'Message or instruct, @ to mention teammates or files, / for commands'
    )
    expect(instance.getResource('en', 'translation', 'ztc.commandCenter.title')).toBeUndefined()
  })

  it('achieves 100% English leaf-key parity and placeholder parity across merged zh and zh-Hant catalogs', () => {
    const mergedEn = collectLeafValues(
      mergeLocaleCatalogWithOverlay(
        readJsonRelative('../../renderer/src/i18n/locales/en.json'),
        pelagoEn as Record<string, unknown>
      )
    )
    const mergedZh = collectLeafValues(
      mergeLocaleCatalogWithOverlay(
        readJsonRelative('../../renderer/src/i18n/locales/zh.json'),
        pelagoZh as Record<string, unknown>
      )
    )
    const mergedZhHant = collectLeafValues(
      mergeLocaleCatalogWithOverlay(
        readJsonRelative('../../renderer/src/i18n/locales/zh-Hant.json'),
        pelagoZhHant as Record<string, unknown>
      )
    )

    const enKeys = Object.keys(mergedEn)
    expect(enKeys.filter((key) => !(key in mergedZh))).toEqual([])
    expect(enKeys.filter((key) => !(key in mergedZhHant))).toEqual([])

    const placeholders = (text: string) =>
      [...text.matchAll(/\{\{[^}]+\}\}/g)].map((m) => m[0]).toSorted().join(',')
    const zhOverlayMap = collectLeafValues(pelagoZh as Record<string, unknown>)
    const zhHantOverlayMap = collectLeafValues(pelagoZhHant as Record<string, unknown>)

    const mismatchedZh = Object.keys(zhOverlayMap).filter(
      (key) => key in mergedEn && placeholders(mergedEn[key]) !== placeholders(zhOverlayMap[key])
    )
    const mismatchedZhHant = Object.keys(zhHantOverlayMap).filter(
      (key) =>
        key in mergedEn && placeholders(mergedEn[key]) !== placeholders(zhHantOverlayMap[key])
    )
    expect(mismatchedZh).toEqual([])
    expect(mismatchedZhHant).toEqual([])
  })

  it('[P1-6] interpolates {{n}}, {{v}}, and {{nodes}} for pelago.pipelines.evalApplied across en, zh, and zh-Hant', async () => {
    const params = { n: 2, v: 4, nodes: 'Draft, Review' }
    const catalogs: ['en' | 'zh' | 'zh-Hant', Record<string, unknown>][] = [
      ['en', pelagoEn as Record<string, unknown>],
      ['zh', pelagoZh as Record<string, unknown>],
      ['zh-Hant', pelagoZhHant as Record<string, unknown>]
    ]
    for (const [lng, catalog] of catalogs) {
      const instance = i18next.createInstance()
      await instance.init({ lng, resources: { [lng]: { translation: catalog } } })
      const rendered = instance.t('pelago.pipelines.evalApplied', params)
      expect(rendered).toContain('2')
      expect(rendered).toContain('v4')
      expect(rendered).toContain('Draft, Review')
    }
  })
})
