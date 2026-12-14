import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { selectAppRailVisible } from '@/components/app-rail/app-rail-layout'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'

type MobilePageToolbarProps = {
  showMobileButton: boolean
  onClose: () => void
  onToggleMobileSidebarButton: () => void
}

export function MobilePageToolbar({
  showMobileButton,
  onClose,
  onToggleMobileSidebarButton
}: MobilePageToolbarProps): React.JSX.Element | null {
  const t = useTranslate()
  const appRailVisible = useAppStore(selectAppRailVisible)
  const topBarMounted = usePelagoTopBarMounted()
  if (appRailVisible && topBarMounted) {
    return null
  }
  const sidebarToggleLabel = showMobileButton
    ? t('auto.components.mobile.MobilePageToolbar.c669abcf8f', 'Hide from sidebar')
    : t('auto.components.mobile.MobilePageToolbar.fb5f28330e', 'Show in sidebar')
  const sidebarToggleTooltip = showMobileButton
    ? t('auto.components.mobile.MobilePageToolbar.e1c7b4a92d', 'Configure in Settings > Mobile.')
    : t(
        'auto.components.mobile.MobilePageToolbar.f3d8e5b71a',
        'Adds the shortcut back to the sidebar.'
      )

  return (
    <div className="mp-page-toolbar">
      {!appRailVisible ? (
        <div className="mp-page-toolbar-primary">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant={showMobileButton ? 'default' : 'secondary'}
                size="sm"
                onClick={onToggleMobileSidebarButton}
                aria-label={sidebarToggleLabel}
              >
                {sidebarToggleLabel}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>
              {sidebarToggleTooltip}
            </TooltipContent>
          </Tooltip>
        </div>
      ) : (
        <div className="mp-page-toolbar-primary" />
      )}

      {!topBarMounted ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-round"
              onClick={onClose}
              aria-label={t(
                'auto.components.mobile.MobilePageToolbar.9883b58693',
                'Close Pelago Mobile'
              )}
            >
              <X className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {t('auto.components.mobile.MobilePageToolbar.ad2284a9e2', 'Close · Esc')}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}
