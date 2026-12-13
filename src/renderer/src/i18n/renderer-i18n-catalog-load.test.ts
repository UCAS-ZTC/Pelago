import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ROOT = resolve(process.cwd())
const CATALOG_TEXT = {
  zh: readFileSync(resolve(ROOT, 'src/renderer/src/i18n/locales/zh.json'), 'utf8'),
  zhHant: readFileSync(resolve(ROOT, 'src/renderer/src/i18n/locales/zh-Hant.json'), 'utf8'),
  pelagoEn: readFileSync(resolve(ROOT, 'src/shared/i18n/pelago-en.json'), 'utf8'),
  pelagoZh: readFileSync(resolve(ROOT, 'src/shared/i18n/pelago-zh.json'), 'utf8'),
  pelagoZhHant: readFileSync(resolve(ROOT, 'src/shared/i18n/pelago-zh-Hant.json'), 'utf8')
}

describe('renderer i18n base + Pelago overlay catalog loading', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        let body: string | null = null
        if (url.startsWith('data:application/json;base64,')) {
          body = Buffer.from(url.slice('data:application/json;base64,'.length), 'base64').toString(
            'utf8'
          )
        } else if (url.includes('pelago-zh-Hant.json')) {
          body = CATALOG_TEXT.pelagoZhHant
        } else if (url.includes('pelago-zh.json')) {
          body = CATALOG_TEXT.pelagoZh
        } else if (url.includes('pelago-en.json')) {
          body = CATALOG_TEXT.pelagoEn
        } else if (url.includes('zh-Hant.json')) {
          body = CATALOG_TEXT.zhHant
        } else if (url.includes('zh.json')) {
          body = CATALOG_TEXT.zh
        }
        if (!body) {
          throw new Error(`Unexpected test fetch URL: ${url.slice(0, 120)}`)
        }
        return { ok: true, status: 200, json: async () => JSON.parse(body) }
      })
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('installs BOTH full zh.json base catalog and pelago-zh.json overlay (never dropping base translations)', async () => {
    const mod = await import('./i18n')
    await mod.setRendererUiLanguage('zh')

    // Base zh.json keys must render in Simplified Chinese with brand sanitized (not English fallback!)
    expect(mod.translate('auto.App.b7a714db1e', 'This page hit an error.')).toBe('此页面出现错误')
    expect(
      mod.translate('auto.App.03a14f6b5b', 'Retry the page or navigate to another Pelago surface.')
    ).toBe('重试此页面，或导航到其他 Pelago 界面')
    expect(
      mod.translate(
        'auto.components.error.boundaries.RecoverableRenderErrorBoundary.55001880db',
        'Retry'
      )
    ).toBe('重试')
    expect(mod.translate('bots.templates.executive-secretary.name', 'Executive secretary')).toBe(
      '全能私人秘书'
    )

    // Pelago overlay keys must also resolve in Simplified Chinese
    expect(mod.translate('pelago.vault.title', 'Account & Credential Archive')).toBe(
      '账号与凭据档案库'
    )
    expect(mod.translate('pelago.dept.newEmployeeBtn', 'New Employee')).toBe('新建员工')
    expect(mod.translate('pelago.meta.localeCode', 'en')).toBe('zh')
  })

  it('switches cleanly between zh, zh-Hant, and en without dropping base or overlay catalogs', async () => {
    const mod = await import('./i18n')
    await mod.setRendererUiLanguage('zh-Hant')
    expect(mod.translate('auto.App.b7a714db1e', 'This page hit an error.')).toBe('此頁面出現錯誤。')
    expect(mod.translate('bots.templates.executive-secretary.name', 'Executive secretary')).toBe(
      '全能私人秘書'
    )
    expect(mod.translate('pelago.vault.title', 'Account & Credential Archive')).toBe(
      '帳號與憑證檔案庫'
    )

    await mod.setRendererUiLanguage('en')
    expect(mod.translate('auto.App.b7a714db1e', 'This page hit an error.')).toBe(
      'This page hit an error.'
    )
    expect(mod.translate('pelago.vault.title', 'Account & Credential Archive')).toBe(
      'Account & Credential Archive'
    )

    await mod.setRendererUiLanguage('zh')
    expect(mod.translate('auto.App.b7a714db1e', 'This page hit an error.')).toBe('此页面出现错误')
  })

  it('preserves Pelago overlays across i18n.reloadResources and direct backend changeLanguage', async () => {
    const mod = await import('./i18n')
    await mod.setRendererUiLanguage('zh')
    await mod.i18n.reloadResources('zh')

    expect(mod.translate('auto.App.b7a714db1e', 'This page hit an error.')).toBe('此页面出现错误')
    expect(mod.translate('pelago.vault.title', 'Account & Credential Archive')).toBe(
      '账号与凭据档案库'
    )
    expect(mod.translate('pelago.dept.newEmployeeBtn', 'New Employee')).toBe('新建员工')
  })

  it('still loads full zh base catalog when Pelago overlay fetch fails', async () => {
    const originalFetch = globalThis.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input)
        let isOverlay = url.includes('pelago-zh.json')
        if (!isOverlay && url.startsWith('data:application/json;base64,')) {
          const decoded = Buffer.from(
            url.slice('data:application/json;base64,'.length),
            'base64'
          ).toString('utf8')
          isOverlay = decoded.includes('"pelago"') && !decoded.includes('"b7a714db1e"')
        }
        if (isOverlay) {
          return { ok: false, status: 503, json: async () => ({}) }
        }
        return originalFetch(input)
      })
    )

    const mod = await import('./i18n')
    await mod.setRendererUiLanguage('zh')
    expect(mod.translate('auto.App.b7a714db1e', 'This page hit an error.')).toBe('此页面出现错误')
  })
})
