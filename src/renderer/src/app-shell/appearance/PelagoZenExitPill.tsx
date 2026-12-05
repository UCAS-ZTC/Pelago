// Floating anti-deadlock exit pill rendered only when Zen mode hides app chrome (not on Settings).
import { Minimize2 } from 'lucide-react'
import { getTitlebarSidebarToggle } from '@/app-shell/chrome/titlebar-sidebar-toggle-ref'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  exitPelagoZenMode,
  useSyncPelagoExperienceModeAttribute
} from './pelago-experience-mode-store'

export function PelagoZenExitPill(): React.JSX.Element | null {
  const t = useTranslate()
  const mode = useSyncPelagoExperienceModeAttribute()
  const isSettings = useAppStore((s) => s.activeView === 'settings')

  if (mode !== 'zen' || isSettings) {
    return null
  }

  const handleExit = () => {
    exitPelagoZenMode()
    requestAnimationFrame(() => {
      if (document.activeElement === document.body || document.activeElement === null) {
        getTitlebarSidebarToggle()?.focus({ preventScroll: true })
      }
    })
  }

  return (
    <div
      data-pelago-zen-exit=""
      className="fixed right-3 bottom-3 z-40 transition-opacity duration-200 motion-reduce:transition-none can-hover:opacity-65 can-hover:hover:opacity-100 can-hover:focus-within:opacity-100"
    >
      <Button
        type="button"
        size="xs"
        variant="outline"
        onClick={handleExit}
        aria-label={t('ztc.mode.exitZenAria', 'Exit Zen focus mode')}
      >
        <Minimize2 className="size-3" />
        <span>{t('ztc.mode.exitZen', 'Exit Zen')}</span>
      </Button>
    </div>
  )
}
