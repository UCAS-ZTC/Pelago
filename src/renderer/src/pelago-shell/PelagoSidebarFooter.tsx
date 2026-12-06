// Compact bottom footer inside PelagoCompanySidebar: conditional Quotas pill, Mobile link, 3-mode status bar popover, Settings, and Help menu.
import { Check, Gauge, MoreHorizontal, Settings, Smartphone, Sparkles } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openPelagoWelcomeWizard } from '@/components/ztc-dashboard/pelago-onboarding-preferences'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { PelagoSidebarQuotasPill } from './PelagoSidebarQuotasPill'
import {
  setPelagoShellVariant,
  setPelagoStatusBarMode,
  usePelagoStatusBarMode,
  type PelagoStatusBarMode
} from './pelago-shell-preferences'

export function PelagoSidebarFooter({
  activeView,
  appVersion,
  statusBarRendered,
  onAfterNavigate,
  onOpenWhatsNew,
  onOpenFeedback
}: {
  activeView: string
  appVersion: string
  statusBarRendered: boolean
  onAfterNavigate?: () => void
  onOpenWhatsNew: () => void
  onOpenFeedback: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const statusBarMode = usePelagoStatusBarMode()

  const modeChoices: { value: PelagoStatusBarMode; label: string }[] = [
    { value: 'always', label: t('pelago.statusBarMode.always', 'Always show') },
    { value: 'projects-only', label: t('pelago.statusBarMode.projectsOnly', 'Projects only') },
    { value: 'hidden', label: t('pelago.statusBarMode.hidden', 'Hidden') }
  ]

  const chooseStatusBarMode = (mode: PelagoStatusBarMode) => {
    setPelagoStatusBarMode(mode)
    if (mode !== 'hidden' && !useAppStore.getState().statusBarVisible) {
      useAppStore.getState().setStatusBarVisible(true)
    }
  }

  const openMobile = () => {
    navigateFromRail(() => {
      const s = useAppStore.getState()
      if (s.activeView === 'settings') {
        s.closeSettingsPage()
      }
      useAppStore.getState().openMobilePage()
      onAfterNavigate?.()
    })
  }

  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-sidebar-border/80 p-2">
      {!statusBarRendered ? <PelagoSidebarQuotasPill /> : null}
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          onClick={openMobile}
          title={t('pelago.nav.mobile', 'Mobile Companion')}
          className={cn(
            'inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-2xs font-medium transition-colors',
            activeView === 'mobile'
              ? 'bg-sidebar-accent text-sidebar-accent-foreground'
              : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
          )}
        >
          <Smartphone className="size-3.5" aria-hidden />
          <span>{t('pelago.sidebar.mobileShort', 'Mobile')}</span>
        </button>

        <div className="flex items-center gap-0.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-pelago-statusbar-menu=""
                aria-label={t('pelago.statusBarMode.menuAria', 'Model quota bar visibility')}
                title={t('pelago.statusBarMode.menuAria', 'Model quota bar visibility')}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
              >
                <Gauge className="size-3.5" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end">
              <DropdownMenuLabel>
                {t('pelago.statusBarMode.title', 'Model quota status bar')}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {modeChoices.map((choice) => (
                <DropdownMenuItem
                  key={choice.value}
                  onClick={() => chooseStatusBarMode(choice.value)}
                >
                  <Check
                    className={cn(
                      'size-3.5',
                      statusBarMode === choice.value ? 'opacity-100' : 'opacity-0'
                    )}
                    aria-hidden
                  />
                  <span>{choice.label}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            aria-label={t('pelago.nav.settings', 'Settings')}
            title={t('pelago.nav.settings', 'Settings')}
            onClick={() => {
              useAppStore.getState().openSettingsPage()
              onAfterNavigate?.()
            }}
            className={cn(
              'inline-flex size-7 items-center justify-center rounded-md transition-colors',
              activeView === 'settings'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <Settings className="size-3.5" aria-hidden />
          </button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('pelago.sidebar.moreAria', 'Help and shell options')}
                title={t('pelago.sidebar.moreAria', 'Help and shell options')}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
              >
                <MoreHorizontal className="size-3.5" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end">
              <DropdownMenuItem
                onClick={() => {
                  onAfterNavigate?.()
                  onOpenWhatsNew()
                }}
              >
                <Sparkles className="size-3.5" aria-hidden />
                <span>{`v${appVersion} · ${t('pelago.whatsNew.pill', "What's new")}`}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  onAfterNavigate?.()
                  openPelagoWelcomeWizard(1)
                }}
              >
                <span>{t('ztc.commandCenter.guide.replayWelcome', 'Replay Welcome Tour')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={() => {
                  onAfterNavigate?.()
                  onOpenFeedback()
                }}
              >
                <span>
                  {t('auto.components.sidebar.SidebarFeedbackDialog.0eb643f07f', 'Send Feedback')}
                </span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={() => {
                  onAfterNavigate?.()
                  setPelagoShellVariant('classic-rail')
                }}
              >
                <span>{t('pelago.shell.switchClassic', 'Switch to Classic Rail')}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  )
}
