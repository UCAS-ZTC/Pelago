// Window event dispatcher & locale resolver for Pelago Zero-Privilege Troubleshooting Assistant.
import { getIntlLocale } from '@/i18n/i18n'
import type { SupportLocale } from '../../../../shared/support/pelago-support-contract'

export type SupportDialogTab = 'chat' | 'health' | 'bundle'

export const PELAGO_OPEN_SUPPORT_EVENT = 'pelago:open-support-assistant'

export type OpenPelagoSupportDetail = {
  tab?: SupportDialogTab
}

export function openPelagoSupportAssistant(tab: SupportDialogTab = 'chat'): void {
  window.dispatchEvent(
    new CustomEvent<OpenPelagoSupportDetail>(PELAGO_OPEN_SUPPORT_EVENT, { detail: { tab } })
  )
}

export function resolveSupportLocale(): SupportLocale {
  const raw = getIntlLocale().toLowerCase()
  if (raw.startsWith('zh-hant') || raw.startsWith('zh-tw') || raw.startsWith('zh-hk')) {
    return 'zh-Hant'
  }
  if (raw.startsWith('zh')) {
    return 'zh'
  }
  return 'en'
}
