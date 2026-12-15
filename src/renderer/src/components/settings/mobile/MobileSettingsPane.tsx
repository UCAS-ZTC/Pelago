import { ArrowRight, Globe, Info, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { MobilePane } from './MobilePane'
import { getMobileOverviewSearchEntry } from './mobile-settings-search'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { MobileRelayBetaNotice } from '../../mobile/pairing/MobileRelayBetaNotice'
import {
  ORCA_UPSTREAM_ANDROID_DOWNLOAD_URL,
  ORCA_UPSTREAM_IOS_APP_STORE_URL
} from '../../mobile/mobile-platform-copy'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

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
  const openShareServer = (): void => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'servers', repoId: null, sectionId: 'share-computer' })
    state.openSettingsPage()
  }
  const openAdvancedSettings = (): void => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'advanced', repoId: null })
    state.openSettingsPage()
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
              <>
                <p>
                  {t(
                    'pelago.mobile.settingsCloudCompatIntro',
                    'Pelago does not ship a standalone mobile APK. For upstream {{client}} Mobile compatibility, install the upstream client from',
                    { client: 'Orca' }
                  )}{' '}
                  <button
                    type="button"
                    onClick={(event) =>
                      openAppHttpLink(ORCA_UPSTREAM_IOS_APP_STORE_URL, { event })
                    }
                    className="cursor-pointer underline underline-offset-2 hover:text-foreground"
                  >
                    {t(
                      'pelago.mobile.upstreamIosAppStoreShort',
                      'Upstream {{client}} iOS (App Store)',
                      { client: 'Orca' }
                    )}
                  </button>
                  {' · '}
                  <button
                    type="button"
                    onClick={(event) =>
                      openAppHttpLink(ORCA_UPSTREAM_ANDROID_DOWNLOAD_URL, { event })
                    }
                    className="cursor-pointer underline underline-offset-2 hover:text-foreground"
                  >
                    {t('pelago.mobile.upstreamAndroidShort', 'Upstream {{client}} Android', {
                      client: 'Orca'
                    })}
                  </button>
                  {t(
                    'auto.components.settings.MobileSettingsPane.installOutro',
                    ', then pair below.'
                  )}
                </p>
                <MobileRelayBetaNotice />
              </>
            ) : (
              <p>
                {t(
                  'pelago.mobile.settingsStandaloneSummary',
                  'Control Pelago from your phone through Feishu or Telegram IM Channels (zero public IP, no extra app), or open the full Pelago web app in your mobile browser via LAN / Tailscale sharing.'
                )}
              </p>
            )}
          </div>
        </SearchableSetting>
      </SettingsGroup>

      {cloudCompatEnabled ? (
        <SettingsGroup>
          <MobilePane />
        </SettingsGroup>
      ) : (
        <SettingsGroup>
          <div
            data-settings-row=""
            data-pelago-mobile-settings-im-row=""
            className="flex flex-wrap items-center justify-between gap-3 py-4"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <MessageSquare
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  {t('pelago.mobile.imCardTitle', 'Control Pelago from Feishu / Telegram')}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'pelago.mobile.settingsImBridgeDesc',
                    'Chat with AI employees, run 0-token commands, and approve actions directly from Feishu or Telegram with zero public IP and no extra mobile app.'
                  )}
                </p>
              </div>
            </div>
            <Button type="button" size="sm" onClick={openImChannels} className="shrink-0">
              <span>{t('pelago.mobile.imCardAction', 'Configure IM Channels')}</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>

          <div
            data-settings-row=""
            data-pelago-mobile-settings-web-share-row=""
            className="flex flex-wrap items-center justify-between gap-3 py-4"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <Globe className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium text-foreground">
                  {t(
                    'pelago.mobile.settingsWebShareTitle',
                    'Browser Web Client (LAN / Tailscale Sharing)'
                  )}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'pelago.mobile.settingsWebShareDesc',
                    'Generate a browser access link in Settings → Runtime Environments → Share this Pelago server to use the full Pelago web app from your phone or tablet browser.'
                  )}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={openShareServer}
              className="shrink-0"
            >
              <span>{t('pelago.mobile.settingsWebShareCta', 'Share this Pelago server')}</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>

          <div
            data-settings-row=""
            data-pelago-mobile-settings-cloud-compat-note=""
            className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs text-muted-foreground"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2.5">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p className="min-w-0 leading-relaxed">
                {t(
                  'pelago.mobile.cloudCompatNoteBody',
                  'Native app QR pairing is only available when optional Cloud Compatibility mode is enabled in Settings → Advanced. Standalone Pelago controls your AI company directly from Feishu or Telegram without installing any extra phone app.'
                )}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={openAdvancedSettings}
              className="shrink-0"
            >
              <span>{t('pelago.mobile.openAdvancedSettings', 'Open Settings → Advanced')}</span>
              <ArrowRight className="size-3" aria-hidden="true" />
            </Button>
          </div>
        </SettingsGroup>
      )}
    </div>
  )
}
