import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'

export const PRIVACY_SETTING_ANCHORS = {
  overview: 'privacy-overview',
  usageData: 'privacy-usage-data',
  diagnostics: 'privacy-diagnostics'
} as const

export const getPrivacyPaneSearchEntries = createLocalizedCatalog(() => [
  {
    targetSectionId: PRIVACY_SETTING_ANCHORS.overview,
    title: translate('auto.components.settings.privacy.search.a966af0840', 'Privacy & telemetry'),
    description: translate(
      'pelago.privacy.searchOverviewDescription',
      'Local-only privacy status and redacted diagnostic bundles.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.privacy.search.10124159f1', 'privacy'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.77d3180def', 'telemetry'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.4104f6f0f3', 'analytics'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.79c319948b', 'usage'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.b021b9cb81', 'anonymous'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.3922051573', 'data')
    ]
  },
  {
    targetSectionId: PRIVACY_SETTING_ANCHORS.usageData,
    title: translate('pelago.privacy.telemetryDisabledTitle', 'Anonymous usage telemetry'),
    description: translate(
      'pelago.privacy.telemetryDisabledDescription',
      'Telemetry is permanently disabled at build time in Pelago. Zero usage data is collected or transmitted.'
    ),
    keywords: [
      ...translateSearchKeyword('auto.components.settings.privacy.search.77d3180def', 'telemetry'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.79c319948b', 'usage'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.b021b9cb81', 'anonymous'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.10124159f1', 'privacy'),
      ...translateSearchKeyword('auto.components.settings.privacy.search.e8bc614a18', 'disable')
    ]
  },
  {
    targetSectionId: PRIVACY_SETTING_ANCHORS.diagnostics,
    title: translate('auto.components.settings.privacy.search.6d258d2ed6', 'Diagnostics'),
    description: translate(
      'pelago.privacy.diagnosticsDescription',
      'Collects recent app activity and errors into a locally redacted file you can review before sharing. Nothing is uploaded automatically.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'auto.components.settings.privacy.search.c0494ff48a',
        'diagnostics'
      ),
      ...translateSearchKeyword(
        'auto.components.settings.privacy.search.1686c07fee',
        'support'
      ),
      ...translateSearchKeyword('pelago.privacy.searchKeyword.bundle', 'bundle'),
      ...translateSearchKeyword('pelago.privacy.searchKeyword.logs', 'logs'),
      'github'
    ]
  }
])
