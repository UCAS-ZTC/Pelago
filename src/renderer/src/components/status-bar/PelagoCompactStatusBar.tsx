// Serene 3-pill default status bar for Simple mode (AI usage · Host connection · Needs-You alerts + pinned More/Mode popover).
import React from 'react'
import { Bell, CheckCircle2, Gauge, Laptop } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { isOwnedSshTargetId } from '../../../../shared/execution-host/execution-host'
import { isListedRemoteServer } from '../../../../shared/remote-runtime/host-catalog/runtime-environments'
import { WorkspaceCleanupStatusChip } from '../workspace-cleanup/removal/run/WorkspaceCleanupStatusChip'
import { StatusBarAttentionPill } from './attention/StatusBarAttentionPill'
import { StatusBarVisibilityMenu } from './composition/StatusBarVisibilityMenu'
import type { useStatusBarController } from './composition/use-status-bar-controller'
import { PelagoStatusBarModeMenu } from './PelagoStatusBarModeMenu'
import { StatusBarUsageArea } from './StatusBarUsageArea'

const SshStatusSegment = lazyWithRetry(() =>
  import('./host-connections/SshStatusSegment').then((module) => ({
    default: module.SshStatusSegment
  }))
)

type StatusBarController = NonNullable<ReturnType<typeof useStatusBarController>>

function hasUserManagedSshTarget(labels: ReadonlyMap<string, string>): boolean {
  for (const id of labels.keys()) {
    if (!isOwnedSshTargetId(id)) {
      return true
    }
  }
  return false
}

export function PelagoCompactStatusBar({
  controller,
  onContextMenuCapture
}: {
  controller: StatusBarController
  onContextMenuCapture: React.MouseEventHandler<HTMLDivElement>
}): React.JSX.Element {
  const t = useTranslate()
  const attention = usePelagoPublishedAttention()
  const hasRemoteHosts = useAppStore(
    (s) =>
      hasUserManagedSshTarget(s.sshTargetLabels) || s.runtimeEnvironments.some(isListedRemoteServer)
  )

  const openHomeInbox = () => {
    navigateFromRail(() => {
      const s = useAppStore.getState()
      if (s.activeView === 'settings') {
        s.closeSettingsPage()
      }
      useAppStore.getState().openZtcDashboardPage('cards')
    })
  }

  const openSettingsPane = (pane: 'servers' | 'models') => {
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

  const localHostButton = (
    <button
      type="button"
      onClick={() => openSettingsPane('servers')}
      title={t('ztc.statusBar.localHostTip', 'Running locally · Click to connect remote hosts')}
      className="inline-flex h-[18px] cursor-pointer items-center gap-1 rounded px-1.5 text-3xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Laptop className="size-3 shrink-0" aria-hidden />
      <span>{t('ztc.statusBar.localHost', 'Local')}</span>
    </button>
  )

  const needsYouCount = attention.homeNeedsYou

  return (
    <div
      data-orca-status-bar=""
      data-pelago-status-bar="simple"
      className="relative flex h-6 min-h-[24px] shrink-0 items-center gap-3 overflow-clip border-t border-border bg-[var(--bg-titlebar,var(--card))] px-3 text-xs whitespace-nowrap select-none [overflow-clip-margin:3px]"
      onContextMenuCapture={onContextMenuCapture}
    >
      {!controller.hasEnabledExternalUsageProviders ? (
        <button
          type="button"
          data-pelago-model-fabric-pill=""
          onClick={() => openSettingsPane('models')}
          className="inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-3xs font-medium whitespace-nowrap text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Gauge className="size-3 shrink-0 text-primary" aria-hidden />
          <span className="shrink-0 whitespace-nowrap">
            {t('pelago.quotaBar.modelFabric', 'Model Fabric')}
          </span>
        </button>
      ) : null}

      {/* Pill 1: Aggregated AI provider usage & account switcher */}
      <StatusBarUsageArea controller={controller} />

      {/* Scrollable middle pills so narrow windows never clip the pinned right mode switcher */}
      <div className="flex min-w-0 items-center overflow-x-auto scrollbar-none">
        <div className="flex w-max items-center gap-2">
          {/* Pill 2: Host / Remote connection status (honors showSsh preference) */}
          {controller.showSsh ? (
            hasRemoteHosts ? (
              <React.Suspense fallback={localHostButton}>
                <SshStatusSegment />
              </React.Suspense>
            ) : (
              localHostButton
            )
          ) : null}

          {/* Pill 3: Unified Needs-You attention summary */}
          <button
            type="button"
            onClick={openHomeInbox}
            data-pelago-statusbar-attention=""
            className={cn(
              'inline-flex h-[18px] cursor-pointer items-center gap-1 rounded px-1.5 text-3xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
              needsYouCount > 0
                ? 'bg-accent text-accent-foreground hover:bg-accent/80'
                : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            {needsYouCount > 0 ? (
              <>
                <Bell className="size-3 shrink-0 text-primary" aria-hidden />
                <span className="tabular-nums">
                  {t('ztc.statusBar.needsYouCount', 'Needs You ({{count}})', {
                    count: needsYouCount
                  })}
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="size-3 shrink-0 text-muted-foreground/80" aria-hidden />
                <span>{t('ztc.statusBar.allClear', 'All clear')}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Pinned outside scroll strip so active cleanup, alerts, and mode switch stay reachable */}
      <WorkspaceCleanupStatusChip />
      <StatusBarAttentionPill />
      <PelagoStatusBarModeMenu
        showFloatingTerminalToggle={controller.showFloatingTerminalToggle}
        showFloatingWorkspaceAttentionDot={controller.showFloatingWorkspaceAttentionDot}
      />

      <StatusBarVisibilityMenu controller={controller} />
    </div>
  )
}
