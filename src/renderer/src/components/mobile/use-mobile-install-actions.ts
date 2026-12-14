import { useCallback } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import type { Platform } from './MobileHero'
import { ANDROID_INSTALL_GUIDE_URL, getInstallCopy } from './mobile-platform-copy'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

export function useMobileInstallActions(platform: Platform): {
  copyInstallUrl: () => Promise<void>
  openAndroidInstallGuide: () => void
  openInstallUrl: () => void
} {
  const mountedRef = useMountedRef()
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)

  const openInstallUrl = useCallback((): void => {
    openAppHttpLink(getInstallCopy(platform, undefined, cloudCompatEnabled).url)
  }, [cloudCompatEnabled, platform])

  const openAndroidInstallGuide = useCallback((): void => {
    openAppHttpLink(ANDROID_INSTALL_GUIDE_URL)
  }, [])

  const copyInstallUrl = useCallback(async (): Promise<void> => {
    try {
      await window.api.ui.writeClipboardText(
        getInstallCopy(platform, undefined, cloudCompatEnabled).url
      )
      if (mountedRef.current) {
        toast.success(
          translate('auto.components.mobile.MobilePage.fad833de8d', 'Install link copied')
        )
      }
    } catch (error) {
      console.error('writeClipboardText failed', error)
      if (mountedRef.current) {
        toast.error(
          translate('auto.components.mobile.MobilePage.baea63c445', 'Failed to copy link')
        )
      }
    }
  }, [cloudCompatEnabled, mountedRef, platform])

  return { copyInstallUrl, openAndroidInstallGuide, openInstallUrl }
}
