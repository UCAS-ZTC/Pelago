// Serene 24px compact status bar for Simple mode (AI usage · Company pulse · Host · Floating Terminal · Mode menu).
import React from 'react'
import { Gauge, Laptop } from 'lucide-react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { leaveSettingsThen } from '@/components/settings/page/settings-leave-guard'
import { useTranslate } from '@/i18n/use-translate'
import { PelagoBottomBarPulse } from '@/pelago-shell/PelagoBottomBarPulse'
import { DockFloatingTerminalButton } from '@/pelago-shell/PelagoQuotaDockPills'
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
  const hasRemoteHosts = useAppStore(
    (s) =>
      hasUserManagedSshTarget(s.sshTargetLabels) || s.runtimeEnvironments.some(isListedRemoteServer)
  )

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

  return (
    <div
      data-orca-status-bar=""
      data-pelago-status-bar="simple"
      className="relative flex h-6 min-h-[24px] shrink-0 items-center gap-3 overflow-clip border-t border-border bg-[var(--bg-titlebar,var(--card))] px-3 text-xs whitespace-nowrap select-none [overflow-clip-margin:3px]"
      onContextMenuCapture={onContextMenuCapture}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {!controller.hasEnabledExternalUsageProviders ? (
          <button
            type="button"
            data-pelago-model-fabric-pill=""
            title={t('pelago.quotaBar.openModelsTip', 'Open Model Routing & Tier Policy')}
            onClick={() => openSettingsPane('models')}
            className="inline-flex h-[18px] shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 text-3xs font-medium whitespace-nowrap text-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Gauge className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="shrink-0 whitespace-nowrap">
              {t('pelago.quotaBar.modelFabric', 'Model Routing Center')}
            </span>
          </button>
        ) : null}
        <StatusBarUsageArea controller={controller} />
      </div>

      <div className="flex min-w-0 shrink-0 items-center">
        <PelagoBottomBarPulse
          variant="compact"
          showHost={controller.showSsh}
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
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {controller.showFloatingTerminalToggle ? (
          <DockFloatingTerminalButton
            actionLabel={controller.floatingTerminalActionLabel}
            shortcut={controller.floatingTerminalShortcut}
            showAttentionDot={controller.showFloatingWorkspaceAttentionDot}
            variant="compact"
          />
        ) : null}
        <WorkspaceCleanupStatusChip />
        <StatusBarAttentionPill />
        <PelagoStatusBarModeMenu
          showFloatingTerminalToggle={controller.showFloatingTerminalToggle}
          showFloatingWorkspaceAttentionDot={controller.showFloatingWorkspaceAttentionDot}
        />
      </div>

      <StatusBarVisibilityMenu controller={controller} />
    </div>
  )
}
