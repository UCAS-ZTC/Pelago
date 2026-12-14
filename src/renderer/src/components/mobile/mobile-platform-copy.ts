import type { Platform } from './MobileHero'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'

export type InstallCopy = { ctaLabel: string; url: string }

export const PELAGO_RELEASES_URL = 'https://github.com/UCAS-ZTC/Pelago/releases'
export const ANDROID_INSTALL_GUIDE_URL = PELAGO_RELEASES_URL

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
        ctaLabel: t('auto.components.mobile.mobile.platform.copy.openAppStore', 'Open App Store'),
        url: 'https://apps.apple.com/app/orca-ide/id6766130217'
      }
    : {
        ctaLabel: t('auto.components.mobile.mobile.platform.copy.downloadApk', 'Download APK'),
        url: PELAGO_RELEASES_URL
      }
}
