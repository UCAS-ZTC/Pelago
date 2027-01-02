// Compact bottom footer inside PelagoCompanySidebar: conditional cleanup/remote status row, model quota card, and bottom utility row.
import React from 'react'
import { Code2, Settings, Smartphone } from 'lucide-react'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { WorkspaceCleanupStatusChip } from '@/components/workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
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
import { PelagoShellMoreMenu } from './PelagoShellMoreMenu'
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

      <div className="@container/sidebar-foot">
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
              'inline-flex h-7 items-center justify-center gap-1 rounded-md px-1.5 text-2xs font-medium whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
              activeView === 'settings'
                ? 'bg-sidebar-accent text-sidebar-accent-foreground ring-1 ring-border/75'
                : 'text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
            )}
          >
            <Settings className="size-3.5" aria-hidden />
            <span className="@max-[14.5rem]/sidebar-foot:hidden">
              {t('pelago.nav.settings', 'Settings')}
            </span>
          </button>

          <PelagoShellMoreMenu
            appVersion={appVersion}
            side="top"
            align="start"
            showRailOptions={showRailOptions}
            onChangeSidebarMode={onChangeSidebarMode}
            onAfterNavigate={onAfterNavigate}
            onOpenWhatsNew={onOpenWhatsNew}
            onOpenFeedback={onOpenFeedback}
          />
        </div>
      </div>
      </div>
    </div>
  )
}
