// Quiet sidebar-footer Quotas pill reusing the real 12-provider UsageRosterPanel when the bottom status bar is hidden.
import { Gauge } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { AntigravitySwitcherMenu } from '@/components/status-bar/accounts/AntigravitySwitcherMenu'
import { ClaudeSwitcherMenu } from '@/components/status-bar/accounts/ClaudeSwitcherMenu'
import { CodexSwitcherMenu } from '@/components/status-bar/accounts/CodexSwitcherMenu'
import { useStatusBarController } from '@/components/status-bar/composition/use-status-bar-controller'
import { isOwnerNotSetUpPlaceholder } from '@/components/status-bar/usage/owner-usage-rate-limits'
import { ProviderDetailsMenu } from '@/components/status-bar/usage/ProviderDetailsMenu'
import { isUsageUrgent } from '@/components/status-bar/usage/StatusBarProviderSegment'
import { UsageRosterPanel } from '@/components/status-bar/usage/UsageRosterPanel'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { setPelagoStatusBarMode } from './pelago-shell-preferences'

export function PelagoSidebarQuotasPill(): React.JSX.Element {
  const t = useTranslate()
  const controller = useStatusBarController(false)

  if (!controller) {
    return (
      <button
        type="button"
        data-pelago-sidebar-quotas=""
        onClick={() => {
          useAppStore.getState().setStatusBarVisible(true)
          setPelagoStatusBarMode('always')
        }}
        className="flex w-full items-center justify-between gap-2 rounded-lg border border-sidebar-border bg-card/60 px-2.5 py-1.5 text-2xs text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="inline-flex items-center gap-1.5 font-medium">
          <Gauge className="size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.quotas.pillLabel', 'Model Quotas')}</span>
        </span>
        <span className="text-3xs">{t('pelago.quotas.showBar', 'Show bar')}</span>
      </button>
    )
  }

  const urgentCount = controller.rosterProviders.filter(isUsageUrgent).length
  const connectedCount = controller.rosterProviders.filter(
    (p) => !isOwnerNotSetUpPlaceholder(p)
  ).length

  return (
    <DropdownMenu
      open={controller.usageMenuOpen}
      onOpenChange={controller.handleUsageMenuOpenChange}
      modal={false}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-sidebar-quotas=""
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-sidebar-border bg-card/70 px-2.5 py-1.5 text-2xs text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Gauge
              className={
                urgentCount > 0
                  ? 'size-3.5 shrink-0 text-ztc-chart-3'
                  : 'size-3.5 shrink-0 text-muted-foreground'
              }
              aria-hidden
            />
            <span>{t('pelago.quotas.pillLabel', 'Model Quotas')}</span>
          </span>
          <span className="text-3xs text-muted-foreground tabular-nums">
            {urgentCount > 0
              ? t('pelago.quotas.lowCount', '{{count}} low', { count: urgentCount })
              : connectedCount > 0
                ? t('pelago.quotas.activeCount', '{{count}} active', { count: connectedCount })
                : t('pelago.quotas.check', 'Inspect')}
          </span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-80">
        <UsageRosterPanel
          actionsAvailable={
            controller.remoteOwner === null ||
            controller.remoteOwner.environmentId !== null ||
            controller.remoteOwner.wslDistro !== undefined
          }
          providers={controller.rosterProviders}
          display={controller.usagePercentageDisplay}
          statusBarUsageMode={controller.statusBarUsageMode}
          onStatusBarUsageModeChange={controller.setStatusBarUsageMode}
          isRefreshing={controller.isRefreshing || controller.anyFetching}
          onRefresh={controller.handleRefresh}
          onOpenProvider={controller.handleOpenProviderAccounts}
          onSignIn={controller.handleOpenProviderAccounts}
          canSignIn={controller.canSignInFromUsageRow}
          onManageAccounts={controller.handleManageAccounts}
          onUsageDetails={controller.handleUsageDetails}
          renderRow={(p, rowNode) => {
            if (isOwnerNotSetUpPlaceholder(p)) {
              return null
            }
            if (p.provider === 'claude') {
              return (
                <ClaudeSwitcherMenu
                  claude={p}
                  ownerUsage={controller.ownerUsage}
                  asSubmenu
                  triggerContent={rowNode}
                />
              )
            }
            if (p.provider === 'codex') {
              return (
                <CodexSwitcherMenu
                  codex={p}
                  ownerUsage={controller.ownerUsage}
                  asSubmenu
                  triggerContent={rowNode}
                />
              )
            }
            if (p.provider === 'antigravity') {
              return (
                <AntigravitySwitcherMenu
                  antigravity={p}
                  ownerUsage={controller.ownerUsage}
                  asSubmenu
                  triggerContent={rowNode}
                />
              )
            }
            return (
              <ProviderDetailsMenu
                provider={p}
                asSubmenu
                triggerContent={rowNode}
                ariaLabel={t(
                  'auto.components.status.bar.UsageRosterPanel.openDetails',
                  'Open usage details'
                )}
              />
            )
          }}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
