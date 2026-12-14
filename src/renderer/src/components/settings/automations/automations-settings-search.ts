import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

export const getAutomationsSettingsSearchEntries = createLocalizedCatalog(() => [
  {
    title: translate('auto.components.settings.automations.9cb6e73d53', 'Open automations'),
    description: translate(
      'auto.components.settings.automations.openAutomationsDescription',
      'Create schedules and inspect recent runs.'
    ),
    keywords: [
      ...translateSearchKeyword(
        'auto.components.settings.automations.keywordAutomations',
        'automations'
      ),
      ...translateSearchKeyword('auto.components.settings.automations.keywordSchedule', 'schedule'),
      ...translateSearchKeyword('auto.components.settings.automations.keywordAgent', 'agent'),
      ...translateSearchKeyword('auto.components.settings.automations.keywordRuns', 'runs')
    ]
  }
])
