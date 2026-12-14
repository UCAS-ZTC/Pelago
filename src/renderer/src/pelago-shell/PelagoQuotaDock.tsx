// Pelago v0.0.7 configurable Model Quota Dock ('dock' capsule tray & 'floating' frosted glass pill) reusing live 12-provider controller.
import React from 'react'
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  ChevronDown,
  Gauge,
  Laptop,
  RefreshCw
} from 'lucide-react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { useActiveTeamChatHostId } from '@/components/pelago-org/PelagoTeamChatSidebarSlot'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import { StatusBarAttentionPill } from '@/components/status-bar/attention/StatusBarAttentionPill'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '@/components/status-bar/composition/status-bar-context-menu-policy'
import { StatusBarVisibilityMenu } from '@/components/status-bar/composition/StatusBarVisibilityMenu'
import { PelagoStatusBarModeMenu } from '@/components/status-bar/PelagoStatusBarModeMenu'
import { StatusBarUsageArea } from '@/components/status-bar/StatusBarUsageArea'
import { isOwnerNotSetUpPlaceholder } from '@/components/status-bar/usage/owner-usage-rate-limits'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import { isUsageUrgent } from '@/components/status-bar/usage/StatusBarProviderSegment'
import { getUsageChipDescription } from '@/components/status-bar/usage/UsageErrorAlert'
import { getUsageHeadlineSection } from '@/components/status-bar/usage/usage-headline-sections'
import { formatBareUsagePercentage } from '@/components/status-bar/usage/usage-percentage-label'
import { usageChipShowsPercentage } from '@/components/status-bar/usage/usage-unit-label'
import { WorkspaceCleanupStatusChip } from '@/components/workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { formatPrepaidBalanceSummary } from '../../../shared/agent-usage/display/prepaid-balance-format'
import { isUsageStatusNotice } from '../../../shared/agent-usage/status-copy/usage-error-copy'
import { isOwnedSshTargetId } from '../../../shared/execution-host/execution-host'
import { isListedRemoteServer } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { usePelagoSidebarMode, usePelagoStatusBarQuietMeta } from './pelago-atelier-preferences'
import { usePelagoProjectsTreeOpen } from './pelago-shell-preferences'
import { useNarrowShellViewport } from './pelago-stage-geometry'
import {
  PelagoUsageRosterPanelContent,
  type PelagoStatusBarController
} from './PelagoUsageRosterPanelContent'

const SshStatusSegment = lazyWithRetry(() =>
  import('@/components/status-bar/host-connections/SshStatusSegment').then((module) => ({
    default: module.SshStatusSegment
  }))
)

function hasUserManagedSshTarget(labels: ReadonlyMap<string, string>): boolean {
  return [...labels.keys()].some((id) => !isOwnedSshTargetId(id))
}

function openHomeInbox(): void {
  navigateFromRail(() => {
    const s = useAppStore.getState()
    if (s.activeView === 'settings') {
      s.closeSettingsPage()
    }
    useAppStore.getState().openZtcDashboardPage('cards')
  })
}

function openSettingsPane(pane: 'servers' | 'models'): void {
  void leaveSettingsThen(
    () => useAppStore.getState().activeView === 'settings',
    () => {
      const s = useAppStore.getState()
      s.openSettingsTarget({ pane, repoId: null })
      if (s.activeView !== 'settings') {
        s.openSettingsPage()
      }
    }
  )
}

function UsageDisplayTogglePill({ display }: { display: 'used' | 'remaining' }): React.JSX.Element {
  const t = useTranslate()
  const setUsagePercentageDisplay = useAppStore((s) => s.setUsagePercentageDisplay)
  const label =
    display === 'used'
      ? t('auto.components.status.bar.usageUnitLabel.used', 'Used')
      : t('auto.components.status.bar.usageUnitLabel.remaining', 'Remaining')

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-quota-unit-toggle=""
          aria-label={t('pelago.quotaBar.unitToggleAria', 'Quota percentage display: {{label}}', {
            label
          })}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border bg-card px-2.5 text-3xs font-medium text-foreground shadow-2xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span>{label}</span>
          <ChevronDown className="size-2.5 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        side="top"
        align="start"
        sideOffset={6}
      >
        <DropdownMenuRadioGroup
          value={display}
          onValueChange={(value) => {
            if (value === 'remaining' || value === 'used') {
              setUsagePercentageDisplay(value)
            }
          }}
        >
          <DropdownMenuRadioItem value="remaining" indicator="check">
            {t('pelago.quotaBar.unitRemaining', 'Show remaining %')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="used" indicator="check">
            {t('pelago.quotaBar.unitUsed', 'Show used %')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Default Executive Atelier 34px rounded-capsule quota dock seamlessly integrated into the bg-sidebar tray. */
export function PelagoQuotaDock({
  controller,
  onContextMenuCapture
}: {
  controller: PelagoStatusBarController
  onContextMenuCapture: React.MouseEventHandler<HTMLDivElement>
}): React.JSX.Element {
  const t = useTranslate()
  const quietMeta = usePelagoStatusBarQuietMeta()
  const attention = usePelagoPublishedAttention()
  const hasRemoteHosts = useAppStore(
    (s) =>
      hasUserManagedSshTarget(s.sshTargetLabels) || s.runtimeEnvironments.some(isListedRemoteServer)
  )
  const needsYouCount = attention.homeNeedsYou
  const showHostSegment = controller.showSsh && (!quietMeta || hasRemoteHosts)
  const showAllClear = !quietMeta && needsYouCount === 0
  const hasAnyPercentage =
    controller.hasVisibleUsageMeters &&
    controller.rosterProviders.some((p) =>
      usageChipShowsPercentage(p, controller.statusBarUsageMode, t)
    )

  const localHostButton = (
    <button
      type="button"
      onClick={() => openSettingsPane('servers')}
      title={t('ztc.statusBar.localHostTip', 'Running locally · Click to connect remote hosts')}
      className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/80 px-2 text-3xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Laptop className="size-3 shrink-0" aria-hidden />
      <span>{t('ztc.statusBar.localHost', 'Local')}</span>
    </button>
  )

  return (
    <div
      data-orca-status-bar=""
      data-pelago-status-bar="dock"
      className="relative flex h-[34px] min-h-[34px] shrink-0 items-center gap-2 overflow-clip bg-sidebar px-3 pb-1 text-xs whitespace-nowrap select-none [overflow-clip-margin:4px]"
      onContextMenuCapture={onContextMenuCapture}
    >
      {hasAnyPercentage ? (
        <UsageDisplayTogglePill display={controller.usagePercentageDisplay} />
      ) : null}

      <StatusBarUsageArea controller={controller} />

      <div className="scrollbar-none flex min-w-0 items-center overflow-x-auto">
        <div className="flex w-max items-center gap-1.5">
          {showHostSegment ? (
            hasRemoteHosts ? (
              <React.Suspense fallback={localHostButton}>
                <SshStatusSegment />
              </React.Suspense>
            ) : (
              localHostButton
            )
          ) : null}

          {needsYouCount > 0 ? (
            <button
              type="button"
              onClick={openHomeInbox}
              data-pelago-statusbar-attention=""
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border bg-accent px-2.5 text-3xs font-medium text-accent-foreground shadow-2xs outline-none transition-colors hover:bg-accent/80 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Bell className="size-3 shrink-0 text-primary" aria-hidden />
              <span className="tabular-nums">
                {t('ztc.statusBar.needsYouCount', 'Needs You ({{count}})', {
                  count: needsYouCount
                })}
              </span>
            </button>
          ) : showAllClear ? (
            <button
              type="button"
              onClick={openHomeInbox}
              data-pelago-statusbar-attention=""
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-card/85 px-2 text-3xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <CheckCircle2 className="size-3 shrink-0" aria-hidden />
              <span>{t('ztc.statusBar.allClear', 'All clear')}</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <WorkspaceCleanupStatusChip />
        <StatusBarAttentionPill />
        <div className="inline-flex h-6 items-center rounded-full border border-border bg-card px-1 shadow-2xs">
          <PelagoStatusBarModeMenu
            showFloatingTerminalToggle={controller.showFloatingTerminalToggle}
            showFloatingWorkspaceAttentionDot={controller.showFloatingWorkspaceAttentionDot}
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
}): React.JSX.Element {
  const t = useTranslate()
  const sidebarMode = usePelagoSidebarMode()
  const narrowMode = useNarrowShellViewport()
  const projectsTreeOpen = usePelagoProjectsTreeOpen()
  const storeSidebarOpen = useAppStore((s) => s.sidebarOpen)
  const storeSidebarWidth = useAppStore((s) => s.sidebarWidth)
  const activeView = useAppStore((s) => s.activeView)
  const isTeamWorkspace = useActiveTeamChatHostId() !== null
  const attention = usePelagoPublishedAttention()

  const connected = controller.rosterProviders.filter((p) => !isOwnerNotSetUpPlaceholder(p))
  const urgentCount = connected.filter(isUsageUrgent).length
  const sortedConnected = [...connected].toSorted(
    (a, b) => Number(isUsageUrgent(b)) - Number(isUsageUrgent(a))
  )
  const preview = sortedConnected.slice(0, 3)

  const showDesktopSidebar = !narrowMode && sidebarMode !== 'hidden'
  const showInlineProjectsTree =
    !narrowMode &&
    activeView === 'terminal' &&
    !isTeamWorkspace &&
    projectsTreeOpen &&
    storeSidebarOpen
  const sidebarPx = showDesktopSidebar ? (sidebarMode === 'rail' ? 64 : 256) : 0
  const treePx = showInlineProjectsTree ? storeSidebarWidth + (showDesktopSidebar ? 8 : 16) : 0
  const stagePadPx = !narrowMode && !showDesktopSidebar && !showInlineProjectsTree ? 8 : 0
  const leftPx = sidebarPx + treePx + stagePadPx + 12

  return (
    <div
      data-orca-status-bar=""
      data-pelago-status-bar="floating"
      onContextMenuCapture={onContextMenuCapture}
      style={{ left: leftPx, maxWidth: `calc(100vw - ${leftPx + 12}px)` }}
      className="fixed bottom-3 z-20 inline-flex h-8 items-center gap-1 rounded-full border border-border bg-card/90 px-1.5 text-2xs text-card-foreground shadow-lg backdrop-blur-md select-none"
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
              className="inline-flex h-6 min-w-0 cursor-pointer items-center gap-2 rounded-full px-2 text-3xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Gauge
                className={cn(
                  'size-3.5 shrink-0',
                  urgentCount > 0 ? 'text-destructive' : 'text-primary'
                )}
                aria-hidden
              />
              {preview.length > 0 ? (
                <span className="flex min-w-0 items-center gap-2 overflow-hidden">
                  {preview.map((p) => {
                    const headline = getUsageHeadlineSection(p, t, 'all')
                    const errDesc = getUsageChipDescription(p, t)
                    return (
                      <span key={p.provider} className="inline-flex shrink-0 items-center gap-1">
                        <ProviderIcon provider={p.provider} size={12} />
                        {headline ? (
                          <span className="tabular-nums">
                            {formatBareUsagePercentage(
                              headline.window.usedPercent,
                              controller.usagePercentageDisplay,
                              t
                            )}
                          </span>
                        ) : p.prepaidBalance ? (
                          <span className="tabular-nums">
                            {formatPrepaidBalanceSummary(p.prepaidBalance)}
                          </span>
                        ) : p.status === 'unavailable' || isUsageStatusNotice(p) ? (
                          <span className="text-muted-foreground tabular-nums">--</span>
                        ) : errDesc ? (
                          <AlertTriangle
                            className="size-3 text-status-warning-text"
                            aria-label={errDesc}
                          />
                        ) : p.status === 'fetching' ? (
                          <span className="text-muted-foreground">···</span>
                        ) : (
                          <span className="text-muted-foreground tabular-nums">—</span>
                        )}
                      </span>
                    )
                  })}
                  {connected.length > preview.length ? (
                    <span className="text-muted-foreground tabular-nums">
                      {`+${connected.length - preview.length}`}
                    </span>
                  ) : null}
                </span>
              ) : (
                <span>{t('pelago.quotas.pillLabel', 'Model Quotas')}</span>
              )}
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
        <button
          type="button"
          data-pelago-model-fabric-pill=""
          onClick={() => openSettingsPane('models')}
          className="inline-flex h-6 min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-2 text-3xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Gauge className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span>{t('pelago.quotaBar.modelFabric', 'Model Fabric')}</span>
        </button>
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

      {attention.homeNeedsYou > 0 ? (
        <button
          type="button"
          onClick={openHomeInbox}
          aria-label={t('ztc.statusBar.needsYouCount', 'Needs You ({{count}})', {
            count: attention.homeNeedsYou
          })}
          className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-accent px-1.5 text-3xs font-medium text-accent-foreground tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Bell className="size-2.5 text-primary" aria-hidden />
          <span>{attention.homeNeedsYou}</span>
        </button>
      ) : null}

      <WorkspaceCleanupStatusChip />
      <StatusBarAttentionPill />

      <span className="h-3.5 w-px shrink-0 bg-border" aria-hidden />
      <PelagoStatusBarModeMenu
        showFloatingTerminalToggle={controller.showFloatingTerminalToggle}
        showFloatingWorkspaceAttentionDot={controller.showFloatingWorkspaceAttentionDot}
      />
      <StatusBarVisibilityMenu controller={controller} />
    </div>
  )
}
