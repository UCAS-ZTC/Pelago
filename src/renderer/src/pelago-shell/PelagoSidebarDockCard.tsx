// Compact 2-row Atelier Status & Mode card portaled into the expanded left sidebar footer (eliminates 1920px empty bottom bar strip).
import React from 'react'
import { Activity, Bell, Bot, CheckCircle2, Gauge } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { StatusBarAttentionPill } from '@/components/status-bar/attention/StatusBarAttentionPill'
import { StatusBarVisibilityMenu } from '@/components/status-bar/composition/StatusBarVisibilityMenu'
import { openPelagoModelConnectDialog } from '@/components/settings/navigation/open-model-connect-dialog'
import { PelagoStatusBarModeMenu } from '@/components/status-bar/PelagoStatusBarModeMenu'
import { WorkspaceCleanupStatusChip } from '@/components/workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { DockFloatingTerminalButton, openQuotaSettingsPane } from './PelagoQuotaDockPills'
import type { PelagoStatusBarController } from './PelagoUsageRosterPanelContent'
import { useActiveEmployees } from './use-active-employees'

function openDashboardSection(section: 'cards' | 'org'): void {
  navigateFromRail(() => {
    const s = useAppStore.getState()
    if (s.activeView === 'settings') {
      s.closeSettingsPage?.()
    }
    useAppStore.getState().openZtcDashboardPage?.(section)
  })
}

export function PelagoSidebarDockCard({
  controller,
  quietMeta,
  onContextMenuCapture
}: {
  controller: PelagoStatusBarController
  quietMeta: boolean
  onContextMenuCapture: React.MouseEventHandler<HTMLDivElement>
}): React.JSX.Element {
  const t = useTranslate()
  const attention = usePelagoPublishedAttention()
  const { count: activeBotCount, waitingForModel, readyLabel } = useActiveEmployees()
  const workingAgents = attention.workingAgents ?? 0
  const needsYouCount = attention.homeNeedsYou ?? 0
  const needsModel = workingAgents === 0 && waitingForModel > 0

  return (
    <div
      data-orca-status-bar=""
      data-pelago-status-bar="sidebar-dock"
      onContextMenuCapture={onContextMenuCapture}
      className="pelago-surface-card relative flex w-full flex-col gap-1.5 rounded-xl border border-sidebar-border/85 bg-card/95 p-2 text-2xs select-none"
    >
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          data-pelago-model-fabric-pill=""
          title={t('pelago.quotaBar.openModelsTip', 'Open Model Routing & Tier Policy')}
          onClick={() => openQuotaSettingsPane('models')}
          className="inline-flex h-6 min-w-0 flex-1 cursor-pointer items-center gap-1 rounded-lg px-1 text-2xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Gauge className="size-3 shrink-0 text-primary" aria-hidden />
          <span className="truncate">
            {t('pelago.quotaBar.modelFabricDockShort', 'Models')}
          </span>
        </button>

        <PelagoStatusBarModeMenu
          align="start"
          showFloatingTerminalToggle={controller.showFloatingTerminalToggle}
          showFloatingWorkspaceAttentionDot={controller.showFloatingWorkspaceAttentionDot}
          triggerClassName="h-6 shrink-0 rounded-lg border border-border/75 bg-muted/45 px-1.5 text-3xs font-medium text-foreground/90 hover:bg-accent hover:text-accent-foreground"
        />
      </div>

      <div className="flex items-center justify-between gap-1 border-t border-border/60 pt-1.5">
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            onClick={needsModel ? () => openPelagoModelConnectDialog() : () => openDashboardSection('org')}
            title={
              needsModel
                ? t('pelago.connectModel.action', 'Connect a model')
                : t('pelago.quotaBar.openOrgTip', 'Open Organization Chart')
            }
            className={cn(
              'inline-flex h-5 min-w-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-3xs whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              workingAgents > 0
                ? 'font-medium text-foreground hover:bg-accent'
                : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            {workingAgents > 0 ? (
              <>
                <Activity
                  className="size-3 shrink-0 animate-pulse text-primary motion-reduce:animate-none"
                  aria-hidden
                />
                <span className="truncate tabular-nums">
                  {t('pelago.quotaBar.workingBots', '{{working}} working · {{total}} online', {
                    working: workingAgents,
                    total: Math.max(activeBotCount, workingAgents)
                  })}
                </span>
              </>
            ) : (
              <>
                <Bot
                  className={cn('size-3 shrink-0', waitingForModel === 0 && 'text-status-success')}
                  aria-hidden
                />
                <span className="truncate tabular-nums">{readyLabel}</span>
              </>
            )}
          </button>

          {needsYouCount > 0 ? (
            <button
              type="button"
              onClick={() => openDashboardSection('cards')}
              data-pelago-statusbar-attention=""
              title={t('pelago.quotaBar.openInboxTip', 'Open Briefing & Needs-You Inbox')}
              className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-accent px-1.5 text-3xs font-medium text-accent-foreground tabular-nums transition-colors hover:bg-accent/80 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <Bell className="size-2.5 shrink-0 text-primary" aria-hidden />
              <span>{needsYouCount}</span>
            </button>
          ) : !quietMeta && waitingForModel === 0 ? (
            <button
              type="button"
              onClick={() => openDashboardSection('cards')}
              data-pelago-statusbar-attention=""
              title={t('pelago.quotaBar.openInboxTip', 'Open Briefing & Needs-You Inbox')}
              className="inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-3xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <CheckCircle2 className="size-3 shrink-0 text-status-success" aria-hidden />
              <span>{t('ztc.statusBar.allClear', 'All clear')}</span>
            </button>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {controller.showFloatingTerminalToggle ? (
            <DockFloatingTerminalButton
              actionLabel={controller.floatingTerminalActionLabel}
              shortcut={controller.floatingTerminalShortcut}
              showAttentionDot={controller.showFloatingWorkspaceAttentionDot}
              variant="compact"
            />
          ) : null}
          <WorkspaceCleanupStatusChip />
          <StatusBarAttentionPill align="start" />
        </div>
      </div>

      <StatusBarVisibilityMenu controller={controller} />
    </div>
  )
}
