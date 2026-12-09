import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'

// Retain the beta qualifier wherever public builds offer Relay (hidden when Cloud Compatibility is off).
export function MobileRelayBetaNotice({
  className
}: {
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  if (!cloudCompatEnabled) {
    return null
  }
  return (
    <p className={cn('text-[11px] text-muted-foreground', className)}>
      {t('auto.components.settings.MobileRelayBetaNotice.notice', 'Orca Relay is in beta.')}
    </p>
  )
}
