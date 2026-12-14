import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { MobilePane } from './MobilePane'
import { getMobileOverviewSearchEntry } from './mobile-settings-search'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { MobileRelayBetaNotice } from '../../mobile/pairing/MobileRelayBetaNotice'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

const ORCA_IOS_APP_STORE_URL = 'https://apps.apple.com/app/orca-ide/id6766130217'
const PELAGO_RELEASES_URL = 'https://github.com/UCAS-ZTC/Pelago/releases'

export function MobileSettingsPane(): React.JSX.Element {
  const t = useTranslate()
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const openImChannels = (): void => {
    const state = useAppStore.getState()
    if (state.activeView === 'settings') {
      state.closeSettingsPage()
    }
    state.openZtcDashboardPage('integrations', { integrationsTab: 'im-bridge' })
  }

  return (
    <div className="space-y-8">
      <SettingsGroup>
        <SearchableSetting
          title={t('auto.components.settings.MobileSettingsPane.e7a3ae8c4e', 'Mobile')}
          description={t(
            'auto.components.settings.MobileSettingsPane.174f4a3c6d',
            'Control terminals and agents from your phone.'
          )}
          keywords={getMobileOverviewSearchEntry().keywords}
          className="py-3"
        >
          <div className="space-y-2 text-xs text-muted-foreground">
            {cloudCompatEnabled ? (
              <p>
                {t(
                  'auto.components.settings.MobileSettingsPane.installIntro',
                  'Install Orca Mobile from the'
                )}{' '}
                <button
                  type="button"
                  onClick={(event) => openAppHttpLink(ORCA_IOS_APP_STORE_URL, { event })}
                  className="cursor-pointer underline underline-offset-2 hover:text-foreground"
                >
                  {t('auto.components.settings.MobileSettingsPane.b5a2ed83ff', 'App Store')}
                </button>
                {' · '}
                <button
                  type="button"
                  onClick={(event) => openAppHttpLink(PELAGO_RELEASES_URL, { event })}
                  className="cursor-pointer underline underline-offset-2 hover:text-foreground"
                >
                  {t('auto.components.settings.MobileSettingsPane.androidApkLabel', 'Android APK')}
                </button>
                {t(
                  'auto.components.settings.MobileSettingsPane.installOutro',
                  ', then pair below.'
                )}
              </p>
            ) : (
              <p>
                {t(
                  'pelago.mobile.settingsStandaloneCopy',
                  'Control Pelago remotely through Feishu or Telegram IM Channels (no public IP or store app required), or pair a compatible client over local LAN / Tailscale below.'
                )}{' '}
                <button
                  type="button"
                  onClick={openImChannels}
                  className="cursor-pointer font-medium text-foreground underline underline-offset-2 hover:text-primary"
                >
                  {t('pelago.mobile.imCardAction', 'Configure IM Channels')}
                </button>
              </p>
            )}
            <MobileRelayBetaNotice />
          </div>
        </SearchableSetting>
      </SettingsGroup>

      <SettingsGroup>
        <MobilePane />
      </SettingsGroup>
    </div>
  )
}
