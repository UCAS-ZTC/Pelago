// Floating anti-deadlock exit pill rendered only when Zen mode hides app chrome (not on Settings).
import { Minimize2, Search, Settings } from 'lucide-react'
import { getTitlebarSidebarToggle } from '@/app-shell/chrome/titlebar-sidebar-toggle-ref'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { useAppStore } from '@/store/index'
import {
  exitPelagoZenMode,
  useSyncPelagoExperienceModeAttribute
} from './pelago-experience-mode-store'

export function PelagoZenExitPill(): React.JSX.Element | null {
  const t = useTranslate()
  const mode = useSyncPelagoExperienceModeAttribute()
  const isSettings = useAppStore((s) => s.activeView === 'settings')
  const sidebarShortcut = useShortcutLabel('sidebar.left.toggle')
  const searchShortcut = useShortcutLabel('worktree.palette')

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

  const exitTooltip = sidebarShortcut
    ? t('ztc.mode.exitZenTooltip', 'Exit Zen mode ({{shortcut}})', { shortcut: sidebarShortcut })
    : t('ztc.mode.exitZenAria', 'Exit Zen focus mode')
  const searchLabel = t('pelago.topbar.search', 'Search')
  const searchTooltip = searchShortcut ? `${searchLabel} (${searchShortcut})` : searchLabel
  const settingsLabel = t('pelago.nav.settings', 'Settings')

  return (
    <TooltipProvider>
      <div
        data-pelago-zen-exit=""
        data-pelago-nodrag=""
        className="fixed bottom-3 left-3 z-40 inline-flex items-center gap-1 rounded-full border border-border/80 bg-card/90 p-1 shadow-md backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none can-hover:opacity-65 can-hover:hover:opacity-100 can-hover:focus-within:opacity-100"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="pill"
              variant="ghost"
              onClick={handleExit}
              aria-label={t('ztc.mode.exitZenAria', 'Exit Zen focus mode')}
            >
              <Minimize2 className="size-3" />
              <span>{t('ztc.mode.exitZen', 'Exit Zen')}</span>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>
            {exitTooltip}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs-round"
              variant="ghost"
              onClick={() => useAppStore.getState().openModal('worktree-palette')}
              aria-label={searchLabel}
            >
              <Search className="size-3.5" aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>
            {searchTooltip}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs-round"
              variant="ghost"
              onClick={() => useAppStore.getState().openSettingsPage()}
              aria-label={settingsLabel}
            >
              <Settings className="size-3.5" aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={6}>
            {settingsLabel}
          </TooltipContent>
        </Tooltip>
      </div>
    </TooltipProvider>
  )
}
