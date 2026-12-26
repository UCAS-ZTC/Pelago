import type { SettingsSearchEntry } from '../../search/settings-search'
import { translate } from '@/i18n/i18n'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

export const getBrowserMv3SearchEntry = createLocalizedCatalog((): SettingsSearchEntry => ({
  title: translate('pelago.browserMv3.title', 'Pelago Chrome/Edge MV3 Extension'),
  description: translate(
    'pelago.browserMv3.description',
    'Drive Chrome or Edge inside a dedicated Pelago Tab Group without touching your active tabs, with 20s idle auto-detach and human-takeover protection.'
  ),
  keywords: [
    'pelago browser',
    'mv3',
    'chrome',
    'edge',
    'extension',
    'tab group',
    'pairing token',
    'remote browser',
    'stop automation'
  ],
  targetSectionId: 'browser-mv3-extension'
}))
