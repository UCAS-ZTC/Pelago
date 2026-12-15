import type { Platform } from './MobileHero'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export type InstallCopy = { ctaLabel: string; url: string }

export const PELAGO_RELEASES_URL = 'https://github.com/UCAS-ZTC/Pelago/releases'
export const ORCA_UPSTREAM_IOS_APP_STORE_URL = 'https://apps.apple.com/app/orca-ide/id6766130217'
export const ORCA_UPSTREAM_ANDROID_DOWNLOAD_URL = 'https://orca.dev/download/android'
export const ANDROID_INSTALL_GUIDE_URL = 'https://orca.dev/docs/android-apk'

export function getInstallCopy(
  platform: Platform,
  t: Translate = translate,
  cloudCompatEnabled = false
): InstallCopy {
  if (!cloudCompatEnabled) {
    return {
      ctaLabel: t('pelago.mobile.viewReleases', 'View Pelago Releases'),
      url: PELAGO_RELEASES_URL
    }
  }
  return platform === 'ios'
    ? {
        ctaLabel: t(
          'pelago.mobile.upstreamIosAppStore',
          'Open Upstream {{client}} iOS (App Store)',
          { client: 'Orca' }
        ),
        url: ORCA_UPSTREAM_IOS_APP_STORE_URL
      }
    : {
        ctaLabel: t(
          'pelago.mobile.upstreamAndroidDownload',
          'Open Upstream {{client}} Android Download',
          { client: 'Orca' }
        ),
        url: ORCA_UPSTREAM_ANDROID_DOWNLOAD_URL
      }
}
