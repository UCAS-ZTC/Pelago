// Compact bottom footer inside PelagoCompanySidebar: conditional Quotas pill, Mobile link, status bar mode/style popover, Settings, and Help menu.
import { Code2, Gauge, Layers, LifeBuoy, MoreHorizontal, Settings, Smartphone, Sparkles } from 'lucide-react'
import {
  exitPelagoZenMode,
  usePelagoExperienceMode,
  usePelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openPelagoSupportAssistant } from '@/components/pelago-support/pelago-support-events'
import { openPelagoWelcomeWizard } from '@/components/ztc-dashboard/pelago-onboarding-preferences'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import { PelagoSidebarQuotasPill } from './PelagoSidebarQuotasPill'
import {
  setPelagoStatusBarStyle,
  usePelagoStatusBarStyle,
  type PelagoStatusBarStyle
} from './pelago-atelier-preferences'
import {
  setPelagoStatusBarMode,
  usePelagoStatusBarMode,
  type PelagoStatusBarMode
} from './pelago-shell-preferences'
import { registerPelagoSidebarDockSlot } from './pelago-sidebar-dock-slot'

export function PelagoSidebarFooter({
  hostId,
  activeView,
  appVersion,
  statusBarRendered,
  showRailOptions = false,
  enableSidebarDockSlot = false,
  onChangeSidebarMode,
  onAfterNavigate,
  onOpenWhatsNew,
  onOpenFeedback
}: {
  hostId: ExecutionHostId
  activeView: string
  appVersion: string
  statusBarRendered: boolean
  showRailOptions?: boolean
  enableSidebarDockSlot?: boolean
  onChangeSidebarMode?: (next: 'expanded' | 'rail' | 'hidden') => void
  onAfterNavigate?: () => void
  onOpenWhatsNew: () => void
  onOpenFeedback: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const experienceMode = usePelagoExperienceMode()
  const workspaceTier = usePelagoWorkspaceTier()
  const statusBarMode = usePelagoStatusBarMode()
  const statusBarStyle = usePelagoStatusBarStyle()

  const modeChoices: { value: PelagoStatusBarMode; label: string }[] = [
    { value: 'always', label: t('pelago.statusBarMode.always', 'Always show') },
    { value: 'projects-only', label: t('pelago.statusBarMode.projectsOnly', 'Projects only') },
    { value: 'hidden', label: t('pelago.statusBarMode.hidden', 'Hidden') }
  ]

  const styleChoices: { value: PelagoStatusBarStyle; label: string }[] = [
    { value: 'dock', label: t('pelago.quotaBar.styleDock', 'Capsule Dock') },
    { value: 'floating', label: t('pelago.quotaBar.styleFloating', 'Floating Pill') },
    { value: 'compact', label: t('pelago.quotaBar.styleCompact', 'Compact Bar') }
  ]

  const chooseStatusBarMode = (mode: PelagoStatusBarMode) => {
    setPelagoStatusBarMode(mode)
    if (mode !== 'hidden') {
      if (experienceMode === 'zen') {
        exitPelagoZenMode()
      }
      if (!useAppStore.getState().statusBarVisible) {
        useAppStore.getState().setStatusBarVisible(true)
      }
    }
  }

  const chooseStatusBarStyle = (next: PelagoStatusBarStyle) => {
    setPelagoStatusBarStyle(next)
    if (workspaceTier !== 'simple') {
      switchPelagoWorkspaceTier('simple')
    }
    if (statusBarMode === 'hidden') {
      setPelagoStatusBarMode('always')
    }
    if (!useAppStore.getState().statusBarVisible) {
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
    <div className="flex shrink-0 flex-col gap-2 border-t border-sidebar-border/45 p-2">
      {enableSidebarDockSlot ? (
        <div
          ref={registerPelagoSidebarDockSlot}
          data-pelago-sidebar-dock-slot=""
          className="empty:hidden"
        />
      ) : null}
      {!statusBarRendered ? <PelagoSidebarQuotasPill hostId={hostId} /> : null}
      <div className="flex items-center justify-between gap-1">
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            aria-current={activeView === 'mobile' ? 'page' : undefined}
            onClick={openMobile}
            title={t('pelago.nav.mobile', 'Mobile Companion')}
            className={cn(
              'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-2xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
              activeView === 'mobile'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-border/75'
                : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <Smartphone className="size-3.5 shrink-0" aria-hidden />
            <span className="whitespace-nowrap">
              {t('pelago.sidebar.mobileShort', 'Mobile')}
            </span>
          </button>

          {workspaceTier === 'simple' ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-pelago-sidebar-ide-switch=""
                  aria-label={t(
                    'pelago.shell.switchEngineeringTip',
                    'Switch to Coding IDE (Company tasks keep running in background)'
                  )}
                  onClick={() => {
                    onAfterNavigate?.()
                    switchPelagoWorkspaceTier('pro')
                  }}
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-2xs font-medium whitespace-nowrap text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
                >
                  <Code2 className="size-3.5 shrink-0" aria-hidden />
                  <span className="whitespace-nowrap">
                    {t('pelago.topbar.engineeringBadge', 'IDE')}
                  </span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6}>
                {t(
                  'pelago.shell.switchEngineeringTip',
                  'Switch to Coding IDE (Company tasks keep running in background)'
                )}
              </TooltipContent>
            </Tooltip>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-pelago-statusbar-menu=""
                aria-label={t('pelago.statusBarMode.menuAria', 'Model quota bar visibility')}
                title={t('pelago.statusBarMode.menuAria', 'Model quota bar visibility')}
                className="inline-flex size-6 items-center justify-center rounded-md text-sidebar-foreground/65 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <Gauge className="size-3.5" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="top"
              align="start"
              collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
            >
              <DropdownMenuLabel>
                {t('pelago.statusBarMode.title', 'Model quota status bar')}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={statusBarMode}
                onValueChange={(value) => {
                  if (value === 'always' || value === 'projects-only' || value === 'hidden') {
                    chooseStatusBarMode(value)
                  }
                }}
              >
                {modeChoices.map((choice) => (
                  <DropdownMenuRadioItem key={choice.value} value={choice.value} indicator="check">
                    <span>{choice.label}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>
                {t('pelago.quotaBar.styleTitle', 'Quota bar style')}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup
                value={statusBarStyle}
                onValueChange={(value) => {
                  if (value === 'dock' || value === 'floating' || value === 'compact') {
                    chooseStatusBarStyle(value)
                  }
                }}
              >
                {styleChoices.map((choice) => (
                  <DropdownMenuRadioItem key={choice.value} value={choice.value} indicator="check">
                    <span>{choice.label}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            aria-label={t('pelago.nav.settings', 'Settings')}
            aria-current={activeView === 'settings' ? 'page' : undefined}
            title={t('pelago.nav.settings', 'Settings')}
            onClick={() => {
              useAppStore.getState().openSettingsPage()
              onAfterNavigate?.()
            }}
            className={cn(
              'inline-flex size-6 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
              activeView === 'settings'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-border/75'
                : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <Settings className="size-3.5" aria-hidden />
          </button>

          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('pelago.sidebar.moreAria', 'Help and shell options')}
                title={t('pelago.sidebar.moreAria', 'Help and shell options')}
                className="inline-flex size-6 items-center justify-center rounded-md text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
              >
                <MoreHorizontal className="size-3.5" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="top"
              align="start"
              collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
            >
              <DropdownMenuItem
                onSelect={() => {
                  onAfterNavigate?.()
                  onOpenWhatsNew()
                }}
              >
                <Sparkles className="size-3.5" aria-hidden />
                <span>{`v${appVersion} · ${t('pelago.whatsNew.pill', "What's new")}`}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  onAfterNavigate?.()
                  openPelagoWelcomeWizard(1)
                }}
              >
                <span>{t('ztc.commandCenter.guide.replayWelcome', 'Replay Welcome Tour')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                data-pelago-open-support-menu=""
                onSelect={() => {
                  onAfterNavigate?.()
                  openPelagoSupportAssistant('chat')
                }}
              >
                <LifeBuoy className="size-3.5" aria-hidden />
                <span>{t('pelago.support.dialogTitle', 'Pelago Troubleshooting Assistant')}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  onAfterNavigate?.()
                  onOpenFeedback()
                }}
              >
                <span>
                  {t('auto.components.sidebar.SidebarFeedbackDialog.0eb643f07f', 'Send Feedback')}
                </span>
              </DropdownMenuItem>
              {showRailOptions && onChangeSidebarMode ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => onChangeSidebarMode('rail')}>
                    <span>{t('pelago.sidebar.collapseToRail', 'Collapse to avatar rail')}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onChangeSidebarMode('hidden')}>
                    <span>{t('pelago.sidebar.hideSidebar', 'Hide sidebar')}</span>
                  </DropdownMenuItem>
                </>
              ) : null}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-pelago-toggle-tier-menu=""
                onSelect={() => {
                  onAfterNavigate?.()
                  switchPelagoWorkspaceTier(workspaceTier === 'pro' ? 'simple' : 'pro')
                }}
              >
                {workspaceTier === 'pro' ? (
                  <>
                    <Sparkles className="size-3.5" aria-hidden />
                    <span>{t('pelago.shell.switchCompanyMode', 'Switch to Company Mode')}</span>
                  </>
                ) : (
                  <>
                    <Layers className="size-3.5" aria-hidden />
                    <span>
                      {t('pelago.shell.switchEngineeringMode', 'Switch to Engineering Mode')}
                    </span>
                  </>
                )}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </div>
  )
}
