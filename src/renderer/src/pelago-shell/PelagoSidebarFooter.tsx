// Compact bottom footer inside PelagoCompanySidebar: conditional cleanup/remote status row, model quota card, and bottom utility row.
import React from 'react'
import {
  Code2,
  Focus,
  LifeBuoy,
  MoreHorizontal,
  Settings,
  Smartphone,
  Sparkles
} from 'lucide-react'
import {
  togglePelagoZenMode,
  usePelagoWorkspaceTier
} from '@/app-shell/appearance/pelago-experience-mode-store'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openPelagoSupportAssistant } from '@/components/pelago-support/pelago-support-events'
import { WorkspaceCleanupStatusChip } from '@/components/workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
import { openPelagoWelcomeWizard } from '@/components/ztc-dashboard/pelago-onboarding-preferences'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useFloatingWorkspaceShortcutLabel } from '@/lib/keyboard/with-shortcut-hint'
import { useAppStore } from '@/store/index'
import { selectFloatingWorkspaceHasUnread } from '@/store/workspaces/floating/floating-workspace-unread-selector'
import { isOwnedSshTargetId } from '../../../shared/execution-host/execution-host'
import { isListedRemoteServer } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { switchPelagoWorkspaceTier } from './pelago-mode-workspace-memory'
import { DockFloatingTerminalButton } from './PelagoQuotaDockPills'
import { PelagoSidebarQuotaCard } from './PelagoSidebarQuotaCard'

const SshStatusSegment = lazyWithRetry(() =>
  import('@/components/status-bar/host-connections/SshStatusSegment').then((module) => ({
    default: module.SshStatusSegment
  }))
)

export function PelagoSidebarFooter({
  activeView,
  appVersion,
  showRailOptions = false,
  onChangeSidebarMode,
  onAfterNavigate,
  onOpenWhatsNew,
  onOpenFeedback
}: {
  activeView: string
  appVersion: string
  showRailOptions?: boolean
  onChangeSidebarMode?: (next: 'expanded' | 'rail' | 'hidden') => void
  onAfterNavigate?: () => void
  onOpenWhatsNew: () => void
  onOpenFeedback: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const workspaceTier = usePelagoWorkspaceTier()
  const statusBarItems = useAppStore((s) => s.statusBarItems)
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const floatingTerminalEnabled = useAppStore((s) => s.settings?.floatingTerminalEnabled === true)
  const floatingTerminalTriggerLocation = useAppStore(
    (s) => s.settings?.floatingTerminalTriggerLocation ?? 'status-bar'
  )
  const floatingWorkspacePanelOpen = useAppStore((s) => s.floatingWorkspacePanelOpen)
  const hasFloatingUnread = useAppStore(selectFloatingWorkspaceHasUnread)
  const floatingTerminalShortcut = useFloatingWorkspaceShortcutLabel('floatingTerminal.toggle')

  const hasRemoteHosts =
    runtimeEnvironments.some(isListedRemoteServer) ||
    Array.from(sshTargetLabels.keys()).some((id) => !isOwnedSshTargetId(id))
  const showSshSegment = statusBarItems.includes('ssh') && hasRemoteHosts
  const showFloatingTerminalButton =
    floatingTerminalEnabled && floatingTerminalTriggerLocation === 'status-bar'
  const floatingTerminalActionLabel = floatingWorkspacePanelOpen
    ? t('auto.components.status.bar.floatingWorkspace.minimize', 'Minimize Floating Workspace')
    : t('auto.components.status.bar.floatingWorkspace.show', 'Show Floating Workspace')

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
      <div
        data-pelago-sidebar-aux-row=""
        className="flex flex-wrap items-center gap-1.5 px-1 empty:hidden"
      >
        <WorkspaceCleanupStatusChip />
        {showSshSegment ? (
          <React.Suspense fallback={null}>
            <SshStatusSegment />
          </React.Suspense>
        ) : null}
      </div>

      <PelagoSidebarQuotaCard variant="card" />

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
          {showFloatingTerminalButton ? (
            <DockFloatingTerminalButton
              actionLabel={floatingTerminalActionLabel}
              shortcut={floatingTerminalShortcut}
              showAttentionDot={!floatingWorkspacePanelOpen && hasFloatingUnread}
              variant="dock"
            />
          ) : null}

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
                data-pelago-toggle-zen-menu=""
                onSelect={() => {
                  onAfterNavigate?.()
                  togglePelagoZenMode()
                }}
              >
                <Focus className="size-3.5" aria-hidden />
                <span>{t('ztc.mode.zenTitle', 'Zen Focus')}</span>
              </DropdownMenuItem>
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
        </div>
      </div>
    </div>
  )
}
