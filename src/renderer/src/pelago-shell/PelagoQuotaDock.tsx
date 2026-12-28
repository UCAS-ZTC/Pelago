// Pelago v0.0.8 centered floating Command Dock ('dock' elevated island & 'floating' frosted glass capsule) reusing live 12-provider controller.
import React, { useRef } from 'react'
import { createPortal } from 'react-dom'
import { Bell, Gauge, Laptop, RefreshCw } from 'lucide-react'
import { usePelagoZenHidesChrome } from '@/app-shell/appearance/pelago-experience-mode-store'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { selectRailPageHidesWorkspaceList } from '@/components/app-rail/app-rail-layout'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { useKeepFloatingTerminalTriggerClear } from '@/components/floating-terminal/trigger/floating-terminal-trigger-keep-clear'
import { useActiveTeamChatHostId } from '@/components/pelago-org/PelagoTeamChatSidebarSlot'
import { StatusBarAttentionPill } from '@/components/status-bar/attention/StatusBarAttentionPill'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '@/components/status-bar/composition/status-bar-context-menu-policy'
import { StatusBarVisibilityMenu } from '@/components/status-bar/composition/StatusBarVisibilityMenu'
import { PelagoStatusBarModeMenu } from '@/components/status-bar/PelagoStatusBarModeMenu'
import { StatusBarUsageArea } from '@/components/status-bar/StatusBarUsageArea'
import { isOwnerNotSetUpPlaceholder } from '@/components/status-bar/usage/owner-usage-rate-limits'
import { isUsageUrgent } from '@/components/status-bar/usage/StatusBarProviderSegment'
import { usageChipShowsPercentage } from '@/components/status-bar/usage/usage-unit-label'
import { WorkspaceCleanupStatusChip } from '@/components/workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { isOwnedSshTargetId } from '../../../shared/execution-host/execution-host'
import { isListedRemoteServer } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { PelagoBottomBarPulse } from './PelagoBottomBarPulse'
import {
  DockFloatingTerminalButton,
  DockQuickSearchButton,
  FloatingQuotaPreviewChips,
  ModelFabricPill,
  openQuotaSettingsPane as openSettingsPane,
  UsageDisplayTogglePill
} from './PelagoQuotaDockPills'
import {
  PelagoUsageRosterPanelContent,
  type PelagoStatusBarController
} from './PelagoUsageRosterPanelContent'
import { PelagoSidebarDockCard } from './PelagoSidebarDockCard'
import { usePelagoSidebarMode, usePelagoStatusBarQuietMeta } from './pelago-atelier-preferences'
import { usePelagoProjectsTreeOpen } from './pelago-shell-preferences'
import { usePelagoSidebarDockSlot } from './pelago-sidebar-dock-slot'
import { useNarrowShellViewport } from './pelago-stage-geometry'
import { useActiveEmployees } from './use-active-employees'
import { useFloatingCapsuleLeftPx } from './use-floating-capsule-left'

const SshStatusSegment = lazyWithRetry(() =>
  import('@/components/status-bar/host-connections/SshStatusSegment').then((module) => ({
    default: module.SshStatusSegment
  }))
)

function hasUserManagedSshTarget(labels: ReadonlyMap<string, string>): boolean {
  return [...labels.keys()].some((id) => !isOwnedSshTargetId(id))
}

function openDashboardSection(section: 'cards' | 'org'): void {
  navigateFromRail(() => {
    const s = useAppStore.getState()
    if (s.activeView === 'settings') {
      s.closeSettingsPage?.()
    }
    useAppStore.getState().openZtcDashboardPage?.(section)
  })
}

/** Default Executive Atelier centered floating Command Dock cradled seamlessly inside the bg-sidebar tray. */
export function PelagoQuotaDock({
  controller,
  onContextMenuCapture
}: {
  controller: PelagoStatusBarController
  onContextMenuCapture: React.MouseEventHandler<HTMLDivElement>
}): React.JSX.Element | null {
  const t = useTranslate()
  const quietMeta = usePelagoStatusBarQuietMeta()
  const sidebarDockSlot = usePelagoSidebarDockSlot()
  const activeView = useAppStore((s) => s.activeView)
  const hasRemoteHosts = useAppStore(
    (s) =>
      hasUserManagedSshTarget(s.sshTargetLabels) || s.runtimeEnvironments.some(isListedRemoteServer)
  )
  const isStandaloneCompactDock =
    !controller.hasVisibleUsageMeters && !controller.hasEnabledExternalUsageProviders
  if (isStandaloneCompactDock && sidebarDockSlot) {
    return createPortal(
      <PelagoSidebarDockCard
        controller={controller}
        quietMeta={quietMeta}
        onContextMenuCapture={onContextMenuCapture}
      />,
      sidebarDockSlot
    )
  }
  const hasCompanyShell =
    typeof document !== 'undefined' &&
    document.querySelector('[data-pelago-shell="company-desk"]') !== null
  if (isStandaloneCompactDock && hasCompanyShell) {
    if (activeView === 'settings') {
      return null
    }
    return (
      <PelagoFloatingQuotaCapsule
        controller={controller}
        onContextMenuCapture={onContextMenuCapture}
      />
    )
  }
  const showHostSegment = controller.showSsh && (!quietMeta || hasRemoteHosts)
  const showModelFabricPill = !controller.hasEnabledExternalUsageProviders
  const hasAnyPercentage =
    controller.hasVisibleUsageMeters &&
    controller.rosterProviders.some((p) => usageChipShowsPercentage(p, controller.statusBarUsageMode, t))
  const usageAreaHasContent =
    controller.hasVisibleUsageMeters || (controller.isEmptyUsageState && controller.showEmptyUsageCta)
  const hasSegment1Content = showModelFabricPill || hasAnyPercentage || usageAreaHasContent

  const localHostButton = (
    <button
      type="button"
      onClick={() => openSettingsPane('servers')}
      title={t('ztc.statusBar.localHostTip', 'Running locally · Click to connect remote hosts')}
      className="inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-full px-2 text-2xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Laptop className="size-3 shrink-0" aria-hidden />
      <span>{t('ztc.statusBar.localHost', 'Local')}</span>
    </button>
  )

  return (
    <div
      data-orca-status-bar=""
      data-pelago-status-bar="dock"
      className="relative flex h-[42px] min-h-[42px] shrink-0 items-center justify-center overflow-clip bg-sidebar px-3 pb-1.5 pt-0.5 text-xs whitespace-nowrap select-none [overflow-clip-margin:4px]"
      onContextMenuCapture={onContextMenuCapture}
    >
      <div
        data-pelago-dock-island=""
        className={cn(
          'inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border border-border/85 bg-card/95 px-2 shadow-[0_2px_10px_-3px_rgb(0_0_0/0.12),0_1px_2px_rgb(0_0_0/0.05)] backdrop-blur-sm dark:shadow-[0_4px_14px_-4px_rgb(0_0_0/0.55)]',
          controller.hasVisibleUsageMeters ? 'w-full max-w-[min(76rem,100%)]' : 'w-fit'
        )}
      >
        <div
          className={cn(
            'flex min-w-0 items-center',
            controller.hasVisibleUsageMeters && 'flex-1',
            (showModelFabricPill || hasAnyPercentage) && usageAreaHasContent && 'gap-1.5'
          )}
        >
          {showModelFabricPill ? <ModelFabricPill /> : null}
          {hasAnyPercentage ? (
            <UsageDisplayTogglePill display={controller.usagePercentageDisplay} />
          ) : null}
          <div
            className={cn(
              'flex min-w-0 items-center',
              controller.hasVisibleUsageMeters && 'flex-1'
            )}
          >
            <StatusBarUsageArea controller={controller} />
          </div>
        </div>

        {hasSegment1Content ? <span aria-hidden className="h-3.5 w-px shrink-0 bg-border/80" /> : null}

        <PelagoBottomBarPulse
          variant="dock"
          quietMeta={quietMeta}
          showHost={showHostSegment}
          hasRemoteHosts={hasRemoteHosts}
          hostNode={
            hasRemoteHosts ? (
              <React.Suspense fallback={localHostButton}>
                <SshStatusSegment />
              </React.Suspense>
            ) : (
              localHostButton
            )
          }
        />

        <span aria-hidden className="h-3.5 w-px shrink-0 bg-border/80" />

        <div className="flex shrink-0 items-center gap-1">
          <DockQuickSearchButton />
          {controller.showFloatingTerminalToggle ? (
            <DockFloatingTerminalButton
              actionLabel={controller.floatingTerminalActionLabel}
              shortcut={controller.floatingTerminalShortcut}
              showAttentionDot={controller.showFloatingWorkspaceAttentionDot}
              variant="dock"
            />
          ) : null}
          <WorkspaceCleanupStatusChip />
          <StatusBarAttentionPill />
          <PelagoStatusBarModeMenu
            showFloatingTerminalToggle={controller.showFloatingTerminalToggle}
            showFloatingWorkspaceAttentionDot={controller.showFloatingWorkspaceAttentionDot}
            triggerClassName="h-6 rounded-full px-2.5 text-2xs text-foreground/85 hover:bg-accent hover:text-accent-foreground"
          />
        </div>
      </div>

      <StatusBarVisibilityMenu controller={controller} />
    </div>
  )
}

/** Optional bottom-left frosted floating glass capsule consuming 0px of bottom vertical stage height. */
export function PelagoFloatingQuotaCapsule({
  controller,
  onContextMenuCapture
}: {
  controller: PelagoStatusBarController
  onContextMenuCapture: React.MouseEventHandler<HTMLDivElement>
}): React.JSX.Element | null {
  const t = useTranslate()
  const capsuleRef = useRef<HTMLDivElement | null>(null)
  const activeView = useAppStore((s) => s.activeView)
  useKeepFloatingTerminalTriggerClear(capsuleRef, activeView !== 'settings', { observeStyle: true })
  const sidebarMode = usePelagoSidebarMode()
  const narrowMode = useNarrowShellViewport()
  const zenHidesChrome = usePelagoZenHidesChrome()
  const projectsTreeOpen = usePelagoProjectsTreeOpen()
  const storeSidebarOpen = useAppStore((s) => s.sidebarOpen)
  const storeSidebarWidth = useAppStore((s) => s.sidebarWidth)
  const listHidden = useAppStore(selectRailPageHidesWorkspaceList)
  const frontTabIsRoom = useAppStore((s) =>
    s.activeView === 'terminal' && s.groupsByWorktree ? selectFrontTab(s)?.contentType === 'room' : false
  )
  const isTeamWorkspace = useActiveTeamChatHostId() !== null
  const attention = usePelagoPublishedAttention()
  const { count: activeBotCount } = useActiveEmployees()
  const workingAgents = attention.workingAgents ?? 0
  const activeDelegations = attention.activeDelegations ?? 0
  const connected = controller.rosterProviders.filter((p) => !isOwnerNotSetUpPlaceholder(p))
  const urgentCount = connected.filter(isUsageUrgent).length
  const preview = [...connected]
    .toSorted((a, b) => Number(isUsageUrgent(b)) - Number(isUsageUrgent(a)))
    .slice(0, 3)

  const showDesktopSidebar =
    !zenHidesChrome && !narrowMode && sidebarMode !== 'hidden' && activeView !== 'settings'
  const showInlineProjectsTree =
    !zenHidesChrome &&
    !narrowMode &&
    activeView === 'terminal' &&
    !isTeamWorkspace &&
    !frontTabIsRoom &&
    !listHidden &&
    projectsTreeOpen &&
    storeSidebarOpen
  const leftPx = useFloatingCapsuleLeftPx({
    showDesktopSidebar,
    sidebarMode,
    showInlineProjectsTree,
    storeSidebarWidth,
    showSettingsOffset: activeView === 'settings' && !narrowMode,
    zenHidesChrome
  })

  if (activeView === 'settings') {
    return null
  }

  return (
    <div
      ref={capsuleRef}
      data-orca-status-bar=""
      data-pelago-status-bar="floating"
      onContextMenuCapture={onContextMenuCapture}
      style={{ left: leftPx, maxWidth: `calc(100vw - ${leftPx + 12}px)` }}
      className="fixed bottom-2.5 z-20 inline-flex h-8 items-center gap-1 overflow-clip rounded-full border border-border/80 bg-card/94 px-1.5 text-2xs whitespace-nowrap text-card-foreground shadow-lg ring-1 ring-border/75 backdrop-blur-md select-none"
    >
      {controller.hasEnabledExternalUsageProviders ? (
        <DropdownMenu
          open={controller.usageMenuOpen}
          onOpenChange={controller.handleUsageMenuOpenChange}
          modal={false}
        >
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-usage-trigger=""
              aria-label={t('pelago.quotas.pillLabel', 'Model Quotas')}
              className="inline-flex h-6 min-w-0 cursor-pointer items-center gap-2 rounded-full px-2 text-2xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Gauge
                className={cn(
                  'size-3.5 shrink-0',
                  urgentCount > 0 ? 'text-destructive' : 'text-primary'
                )}
                aria-hidden
              />
              <FloatingQuotaPreviewChips
                preview={preview}
                totalConnected={connected.length}
                usagePercentageDisplay={controller.usagePercentageDisplay}
              />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
            side="top"
            align="start"
            sideOffset={8}
            collisionPadding={{ top: 8, bottom: 32, left: 8, right: 8 }}
            variant="picker"
            className="w-[440px] max-w-[calc(100vw-1rem)]"
            onPointerDownOutside={controller.usageMenuFocusHandoff.onPointerDownOutside}
            onCloseAutoFocus={controller.usageMenuFocusHandoff.onCloseAutoFocus}
          >
            <PelagoUsageRosterPanelContent controller={controller} />
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        <ModelFabricPill bordered={false} />
      )}

      {controller.hasVisibleUsageMeters ? (
        <button
          type="button"
          onClick={controller.handleRefresh}
          disabled={controller.isRefreshing}
          aria-label={t('auto.components.status.bar.StatusBar.3325d996cb', 'Refresh rate limits')}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        >
          <RefreshCw
            className={cn(
              'size-3',
              (controller.isRefreshing || controller.anyFetching) &&
                'animate-spin motion-reduce:animate-none'
            )}
            aria-hidden
          />
        </button>
      ) : null}

      {workingAgents > 0 || activeDelegations > 0 ? (
        <button
          type="button"
          data-pelago-floating-live=""
          onClick={() => openDashboardSection('org')}
          title={t('pelago.quotaBar.openOrgTip', 'Open Organization Chart')}
          aria-label={
            workingAgents > 0
              ? t('pelago.quotaBar.workingBots', '{{working}} working · {{total}} online', {
                  working: workingAgents,
                  total: Math.max(activeBotCount, workingAgents)
                })
              : t('pelago.quotaBar.delegationsActive', '{{count}} collaborating', {
                  count: activeDelegations
                })
          }
          className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-primary/12 px-1.5 text-2xs font-medium text-foreground tabular-nums transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            aria-hidden
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary motion-reduce:animate-none"
          />
          <span>{workingAgents > 0 ? workingAgents : activeDelegations}</span>
        </button>
      ) : null}

      {attention.homeNeedsYou > 0 ? (
        <button
          type="button"
          onClick={() => openDashboardSection('cards')}
          aria-label={t('ztc.statusBar.needsYouCount', 'Needs You ({{count}})', {
            count: attention.homeNeedsYou
          })}
          className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-accent px-1.5 text-2xs font-medium text-accent-foreground tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Bell className="size-2.5 text-primary" aria-hidden />
          <span>{attention.homeNeedsYou}</span>
        </button>
      ) : null}

      {controller.showFloatingTerminalToggle ? (
        <DockFloatingTerminalButton
          actionLabel={controller.floatingTerminalActionLabel}
          shortcut={controller.floatingTerminalShortcut}
          showAttentionDot={controller.showFloatingWorkspaceAttentionDot}
          variant="dock"
        />
      ) : null}

      <WorkspaceCleanupStatusChip />
      <StatusBarAttentionPill align="start" />

      <span className="h-3.5 w-px shrink-0 bg-border" aria-hidden />
      <PelagoStatusBarModeMenu
        align="start"
        showFloatingTerminalToggle={controller.showFloatingTerminalToggle}
        showFloatingWorkspaceAttentionDot={controller.showFloatingWorkspaceAttentionDot}
        triggerClassName="h-6 rounded-full px-2 text-2xs"
      />
      <StatusBarVisibilityMenu controller={controller} />
    </div>
  )
}
