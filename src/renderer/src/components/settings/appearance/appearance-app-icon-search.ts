import type { SettingsSearchEntry } from '../search/settings-search'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import { translateSearchKeyword } from '../search/settings-search-keywords'

function buildAppIconEntries(isWindows: boolean): SettingsSearchEntry[] {
  return [
    {
      title: translate('auto.components.settings.appearance.search.19aa904233', 'App icon'),
      description: isWindows
        ? translate(
            'pelago.settings.appearance.appIconDescWindows',
            'Choose the app icon shown in the taskbar and window switcher.'
          )
        : translate(
            'auto.components.settings.appearance.search.e80c2af428',
            'Choose the app icon shown in the Dock and window switcher.'
          ),
      keywords: [
        ...translateSearchKeyword(
          'auto.components.settings.appearance.search.2cfb3420c0',
          'app icon'
        ),
        ...translateSearchKeyword('auto.components.settings.appearance.search.1f2880a9d5', 'pelago'),
        ...(isWindows
          ? ['taskbar']
          : translateSearchKeyword('auto.components.settings.appearance.search.d18b54ca90', 'dock')),
        ...translateSearchKeyword('auto.components.settings.appearance.search.e5bc35d59e', 'window'),
        ...translateSearchKeyword(
          'auto.components.settings.appearance.search.651f35b2c6',
          'switcher'
        ),
        ...translateSearchKeyword('settings.appearance.appIcon.customKeyword', 'custom'),
        ...translateSearchKeyword('settings.appearance.appIcon.importKeyword', 'import')
      ]
    }
  ]
}

const getWindowsAppIconEntries = createLocalizedCatalog((): SettingsSearchEntry[] =>
  buildAppIconEntries(true)
)

const getDefaultAppIconEntries = createLocalizedCatalog((): SettingsSearchEntry[] =>
  buildAppIconEntries(false)
)

export function getAppIconEntries(): SettingsSearchEntry[] {
  return getRendererAppPlatform() === 'win32'
    ? getWindowsAppIconEntries()
    : getDefaultAppIconEntries()
}
