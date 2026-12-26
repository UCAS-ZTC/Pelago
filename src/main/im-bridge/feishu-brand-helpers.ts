// Dual-brand Feishu (domestic CN) / Lark (international) endpoint & copy resolution helpers.
import {
  resolveFeishuBaseUrl,
  type FeishuDomain
} from '../../shared/im-bridge/im-bridge-schemas'
import { buildFeishuConsoleAuthUrl } from './feishu-api-diagnostics'
import type { ImBridgeLocale } from './im-bridge-i18n'

export type FeishuBrandProfile = {
  domain: FeishuDomain
  brandName: string
  apiBaseUrl: string
  consoleUrl: string
  missingCredsMessage: string
  openConsoleLabel: string
}

export function resolveFeishuBrandProfile(
  domain: FeishuDomain,
  options?: { locale?: ImBridgeLocale; appId?: string; customBaseUrl?: string }
): FeishuBrandProfile {
  const locale = options?.locale ?? 'en'
  const isLark = domain === 'lark'
  const apiBaseUrl = resolveFeishuBaseUrl(domain, options?.customBaseUrl)
  const consoleUrl = buildFeishuConsoleAuthUrl(domain, options?.appId)

  if (isLark) {
    const brandName = 'Lark'
    return {
      domain: 'lark',
      brandName,
      apiBaseUrl,
      consoleUrl,
      missingCredsMessage:
        locale === 'zh'
          ? 'Lark App ID \u548c App Secret \u4e3a\u5fc5\u586b\u9879\u3002'
          : locale === 'zh-Hant'
            ? 'Lark App ID \u8207 App Secret \u70ba\u5fc5\u586b\u9805\u76ee\u3002'
            : 'Lark App ID and App Secret are required.',
      openConsoleLabel:
        locale === 'zh'
          ? '\u6253\u5f00 Lark \u5f00\u53d1\u8005\u540e\u53f0\u6743\u9650\u914d\u7f6e'
          : locale === 'zh-Hant'
            ? '\u958b\u555f Lark \u958b\u767c\u8005\u5f8c\u53f0\u6b0a\u9650\u8a2d\u5b9a'
            : 'Open Lark Developer Console permissions'
    }
  }

  const brandName = locale === 'zh' ? '\u98de\u4e66' : locale === 'zh-Hant' ? '\u98db\u66f8' : 'Feishu'
  return {
    domain: 'feishu',
    brandName,
    apiBaseUrl,
    consoleUrl,
    missingCredsMessage:
      locale === 'zh'
        ? '\u98de\u4e66 App ID \u548c App Secret \u4e3a\u5fc5\u586b\u9879\u3002'
        : locale === 'zh-Hant'
          ? '\u98db\u66f8 App ID \u8207 App Secret \u70ba\u5fc5\u586b\u9805\u76ee\u3002'
          : 'Feishu App ID and App Secret are required.',
    openConsoleLabel:
      locale === 'zh'
        ? '\u6253\u5f00\u98de\u4e66\u5f00\u53d1\u8005\u540e\u53f0\u6743\u9650\u914d\u7f6e'
        : locale === 'zh-Hant'
          ? '\u958b\u555f\u98db\u66f8\u958b\u767c\u8005\u5f8c\u53f0\u6b0a\u9650\u8a2d\u5b9a'
          : 'Open Feishu Console permissions'
  }
}
