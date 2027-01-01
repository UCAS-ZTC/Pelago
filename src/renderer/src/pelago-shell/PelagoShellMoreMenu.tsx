// Shared Help & Shell "..." dropdown menu (What's new, Welcome Tour, Troubleshooting, Feedback, Docs, GitHub, Restart, Mode switch) + Restart confirmation dialog.
import {
  BookOpen,
  ExternalLink,
  Focus,
  Github,
  LifeBuoy,
  MoreHorizontal,
  RotateCw,
  Sparkles
} from 'lucide-react'
import {
  togglePelagoZenMode,
  usePelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { openPelagoSupportAssistant } from '@/components/pelago-support/pelago-support-events'
import { openHelpLink } from '@/components/sidebar/chrome/help-link-open'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { openPelagoWelcomeWizard } from '@/components/ztc-dashboard/pelago-onboarding-preferences'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import {
  executePelagoAppRestart,
  PELAGO_DOCS_URL,
  PELAGO_GITHUB_URL,
  requestPelagoAppRestart,
  requestPelagoFeedbackDialog,
  usePelagoAppRestarting
} from './pelago-shell-more-actions'
import { openPelagoWhatsNewSheet } from './pelago-shell-preferences'

export function PelagoShellMoreMenu({
  appVersion,
  side = 'top',
  align = 'start',
  triggerClassName,
  triggerLabel,
  showRailOptions = false,
  onChangeSidebarMode,
  onAfterNavigate,
  onOpenWhatsNew,
  onOpenFeedback,
  onRequestRestart
}: {
  appVersion?: string
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  triggerClassName?: string
  triggerLabel?: string
  showRailOptions?: boolean
  onChangeSidebarMode?: (next: 'expanded' | 'rail' | 'hidden') => void
  onAfterNavigate?: () => void
  onOpenWhatsNew?: () => void
  onOpenFeedback?: () => void
  onRequestRestart?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const workspaceTier = usePelagoWorkspaceTier()
  const isRestarting = usePelagoAppRestarting()
  const cleanVersion = appVersion?.replace(/^v/i, '').trim() ?? ''
  const whatsNewLabel = cleanVersion
    ? `v${cleanVersion} · ${t('pelago.whatsNew.pill', "What's new")}`
    : t('pelago.whatsNew.pill', "What's new")
  const moreAria = t('pelago.sidebar.moreAria', 'Help and shell options')

  const openWhatsNew = (): void => {
    onAfterNavigate?.()
    if (onOpenWhatsNew) {
      onOpenWhatsNew()
    } else {
      openPelagoWhatsNewSheet()
    }
  }

  const openFeedback = (): void => {
    onAfterNavigate?.()
    if (onOpenFeedback) {
      onOpenFeedback()
    } else {
      requestPelagoFeedbackDialog()
    }
  }

  const requestRestart = (): void => {
    onAfterNavigate?.()
    if (onRequestRestart) {
      onRequestRestart()
    } else {
      requestPelagoAppRestart()
    }
  }

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-shell-more-menu=""
          aria-label={moreAria}
          title={moreAria}
          className={cn(
            triggerLabel
              ? 'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring'
              : 'inline-flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-foreground/75 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
            triggerClassName
          )}
        >
          <MoreHorizontal className={triggerLabel ? 'size-4 shrink-0' : 'size-3.5'} aria-hidden />
          {triggerLabel ? <span className="truncate">{triggerLabel}</span> : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={side}
        align={align}
        collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
      >
        <DropdownMenuItem onSelect={openWhatsNew}>
          <Sparkles className="size-3.5" aria-hidden />
          <span>{whatsNewLabel}</span>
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
        <DropdownMenuItem onSelect={openFeedback}>
          <span>
            {t('auto.components.sidebar.SidebarFeedbackDialog.0eb643f07f', 'Send Feedback')}
          </span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            onAfterNavigate?.()
            openHelpLink(PELAGO_DOCS_URL)
          }}
        >
          <BookOpen className="size-3.5" aria-hidden />
          <span>{t('pelago.help.docs', 'Docs')}</span>
          <ExternalLink className="ml-auto size-3 text-muted-foreground" aria-hidden />
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            onAfterNavigate?.()
            openHelpLink(PELAGO_GITHUB_URL)
          }}
        >
          <Github className="size-3.5" aria-hidden />
          <span>{t('pelago.help.github', 'GitHub')}</span>
          <ExternalLink className="ml-auto size-3 text-muted-foreground" aria-hidden />
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={isRestarting} onSelect={requestRestart}>
          <RotateCw className="size-3.5" aria-hidden />
          <span>{t('auto.components.sidebar.SidebarSettingsHelpMenu.ad3d3ed7f1', 'Restart Pelago')}</span>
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
          data-pelago-toggle-zen-menu=""
          onSelect={() => {
            onAfterNavigate?.()
            togglePelagoZenMode()
          }}
        >
          <Focus className="size-3.5" aria-hidden />
          <span>{t('ztc.mode.zenTitle', 'Zen Focus')}</span>
        </DropdownMenuItem>
        {/* Company Mode has its own button for the way over. */}
        {workspaceTier === 'pro' ? (
          <DropdownMenuItem
            data-pelago-toggle-tier-menu=""
            onSelect={() => {
              onAfterNavigate?.()
              switchPelagoWorkspaceTier('simple')
            }}
          >
            <Sparkles className="size-3.5" aria-hidden />
            <span>{t('pelago.shell.switchCompanyMode', 'Switch to Company Mode')}</span>
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PelagoRestartConfirmDialog({
  open,
  onOpenChange
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const isRestarting = usePelagoAppRestarting()

  const confirmRestart = (): void => {
    onOpenChange(false)
    void executePelagoAppRestart(t)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="sm:max-w-[380px]">
        <DialogHeader>
          <DialogTitle>{t('pelago.help.restartConfirmTitle', 'Restart Pelago?')}</DialogTitle>
          <DialogDescription>
            {t(
              'pelago.help.restartConfirmDesc',
              'Work in progress stops. After Pelago opens again, press Resume to go on with it.'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button type="button" disabled={isRestarting} onClick={confirmRestart}>
            {t('auto.components.sidebar.SidebarSettingsHelpMenu.ad3d3ed7f1', 'Restart Pelago')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
