// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@/i18n/i18n'
import zhBaseCatalog from '@/i18n/locales/zh.json'
import { advanceTranslationResourceVersion } from '@/i18n/translation-resource-version'
import { applyPelagoLocaleOverlay } from '../../../../../shared/i18n/pelago-locale-overlay'
import { getPrivacyPaneSearchEntries, PRIVACY_SETTING_ANCHORS } from './privacy-search'

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('privacy-search Diagnostics localized keywords', () => {
  it('retains localized support keyword and localizes bundle/logs keywords in zh', async () => {
    i18n.addResourceBundle('zh', 'translation', zhBaseCatalog, true, false)
    applyPelagoLocaleOverlay(i18n, 'en')
    applyPelagoLocaleOverlay(i18n, 'zh')
    advanceTranslationResourceVersion()

    await i18n.changeLanguage('en')
    const enDiagnostics = getPrivacyPaneSearchEntries().find(
      (entry) => entry.targetSectionId === PRIVACY_SETTING_ANCHORS.diagnostics
    )
    expect(enDiagnostics).toBeDefined()
    expect(enDiagnostics?.keywords).toContain('support')
    expect(enDiagnostics?.keywords).toContain('logs')
    expect(enDiagnostics?.keywords).toContain('bundle')

    await i18n.changeLanguage('zh')
    const zhDiagnostics = getPrivacyPaneSearchEntries().find(
      (entry) => entry.targetSectionId === PRIVACY_SETTING_ANCHORS.diagnostics
    )
    expect(zhDiagnostics?.keywords).toContain('支持')
    expect(zhDiagnostics?.keywords).toContain('日志')
    expect(zhDiagnostics?.keywords).toContain('诊断包')
  })
})
