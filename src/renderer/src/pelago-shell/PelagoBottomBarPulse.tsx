// Live Company Pulse inline status group shared by PelagoQuotaDock and PelagoCompactStatusBar (100% in-memory signals, zero extra polling).
import React, { useSyncExternalStore } from 'react'
import { Activity, Bell, CheckCircle2, FolderGit2, Laptop, Network } from 'lucide-react'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { openCodeWorkspaceFromRail } from '@/components/app-rail/pelago-code-workspace-switch'
import { usePelagoPublishedAttention } from '@/components/app-rail/use-pelago-rail-attention'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useTranslate } from '@/i18n/use-translate'
import { readBotHostState, readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { isRepoHidden } from '../../../shared/project/catalog/hidden-projects'
import { openQuotaSettingsPane } from './PelagoQuotaDockPills'

function navigateDashboard(section: 'cards' | 'org' | 'shared'): void {
  navigateFromRail(() => {
    const s = useAppStore.getState()
    if (s.activeView === 'settings') {
      s.closeSettingsPage?.()
    }
    s.openZtcDashboardPage?.(section)
  })
}

function navigateWorkspaces(): void {
  navigateFromRail(() => {
    void openCodeWorkspaceFromRail(useAppStore, { ensureOpen: true })
  })
}

export function useActiveBotCount(): number {
  const selectedHostId = useSelectedPelagoHostId()
  const bots = useSyncExternalStore(subscribeToBotChanges, readBots, () => [])
  let active = 0
  for (const bot of bots) {
    if (
      !bot.paused &&
      bot.hostId === selectedHostId &&
      readBotHostState(bot.hostId) === 'live'
    ) {
      active += 1
    }
  }
  return active
}

export function PelagoBottomBarPulse({
  variant = 'dock',
  quietMeta = false,
  showHost = false,
  hasRemoteHosts = false,
  hostNode
}: {
  variant?: 'dock' | 'compact'
  quietMeta?: boolean
  showHost?: boolean
  hasRemoteHosts?: boolean
  hostNode?: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const attention = usePelagoPublishedAttention()
  const activeBotCount = useActiveBotCount()
  const repoCount = useAppStore((s) =>
    Array.isArray(s.repos)
      ? s.repos.filter((repo) => !isRepoHidden(repo) && !repo.orcadRetained).length
      : 0
  )

  const workingAgents = attention.workingAgents ?? 0
  const activeDelegations = attention.activeDelegations ?? 0
  const needsYouCount = attention.homeNeedsYou ?? 0

  const showCollaborations = activeDelegations > 0 || !quietMeta
  const showAttention = needsYouCount > 0 || !quietMeta

  const employeesLabel =
    workingAgents > 0
      ? t('pelago.quotaBar.workingBots', '{{working}} working · {{total}} online', {
          working: workingAgents,
          total: Math.max(activeBotCount, workingAgents)
        })
      : t('pelago.quotaBar.activeBots', '{{count}} ready', { count: activeBotCount })

  const collaborationsLabel =
    activeDelegations > 0
      ? t('pelago.quotaBar.delegationsActive', '{{count}} collaborating', {
          count: activeDelegations
        })
      : t('pelago.quotaBar.delegationsIdle', '0 collaborating')

  const attentionLabel =
    needsYouCount > 0
      ? t('ztc.statusBar.needsYouCount', 'Needs You ({{count}})', { count: needsYouCount })
      : t('ztc.statusBar.allClear', 'All clear')

  const isDock = variant === 'dock'
  const pillClass = cn(
    'inline-flex shrink-0 cursor-pointer items-center whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
    isDock
      ? 'h-6 gap-1.5 rounded-full px-2 text-2xs'
      : 'h-[18px] gap-1 rounded px-1.5 text-3xs'
  )

  const divider = (
    <span
      aria-hidden
      className={cn('h-3 w-px shrink-0', isDock ? 'bg-border/65' : 'bg-border/70')}
    />
  )

  return (
    <div
      data-pelago-bottom-pulse={variant}
      role="group"
      aria-label={t('pelago.quotaBar.pulseAria', 'Company live status')}
      className={cn(
        'inline-flex min-w-0 max-w-full items-center overflow-x-auto scrollbar-none',
        isDock ? 'gap-0.5' : 'gap-1'
      )}
    >
      <button
        type="button"
        onClick={() => navigateDashboard('org')}
        title={t('pelago.quotaBar.openOrgTip', 'Open Organization Chart')}
        aria-label={employeesLabel}
        className={cn(
          pillClass,
          workingAgents > 0
            ? 'font-medium text-foreground hover:bg-accent'
            : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
        )}
      >
        {workingAgents > 0 ? (
          <Activity
            className="size-3 shrink-0 animate-pulse text-primary motion-reduce:animate-none"
            aria-hidden
          />
        ) : (
          <span
            aria-hidden
            data-pelago-status-dot="active"
            className="size-1.5 shrink-0 rounded-full"
          />
        )}
        <span aria-hidden className="tabular-nums sm:hidden">
          {workingAgents > 0 ? workingAgents : activeBotCount}
        </span>
        <span className="hidden tabular-nums sm:inline">{employeesLabel}</span>
      </button>

      {showCollaborations ? (
        <span
          className={cn(
            'items-center',
            isDock ? 'gap-0.5' : 'gap-1',
            activeDelegations > 0 ? 'inline-flex' : 'hidden md:inline-flex'
          )}
        >
          {divider}
          <button
            type="button"
            onClick={() => navigateDashboard('org')}
            title={t('pelago.quotaBar.openOrgTip', 'Open Organization Chart')}
            aria-label={collaborationsLabel}
            className={cn(
              pillClass,
              activeDelegations > 0
                ? 'font-medium text-foreground hover:bg-accent'
                : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            <Network
              className={cn(
                'size-3 shrink-0',
                activeDelegations > 0 ? 'text-primary' : 'text-muted-foreground/80'
              )}
              aria-hidden
            />
            <span aria-hidden className="tabular-nums sm:hidden">
              {activeDelegations}
            </span>
            <span className="hidden tabular-nums sm:inline">{collaborationsLabel}</span>
          </button>
        </span>
      ) : null}

      {showAttention ? (
        <span
          className={cn(
            'items-center',
            isDock ? 'gap-0.5' : 'gap-1',
            needsYouCount > 0 ? 'inline-flex' : 'hidden sm:inline-flex'
          )}
        >
          {divider}
          <button
            type="button"
            onClick={() => navigateDashboard('cards')}
            data-pelago-statusbar-attention=""
            title={t('pelago.quotaBar.openInboxTip', 'Open Briefing & Needs-You Inbox')}
            aria-label={attentionLabel}
            className={cn(
              pillClass,
              needsYouCount > 0
                ? 'bg-accent font-medium text-accent-foreground hover:bg-accent/80'
                : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            {needsYouCount > 0 ? (
              <>
                <Bell className="size-3 shrink-0 text-primary" aria-hidden />
                <span aria-hidden className="tabular-nums sm:hidden">
                  {needsYouCount}
                </span>
                <span className="hidden tabular-nums sm:inline">{attentionLabel}</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="size-3 shrink-0 text-status-success" aria-hidden />
                <span>{attentionLabel}</span>
              </>
            )}
          </button>
        </span>
      ) : null}

      {repoCount > 0 ? (
        <span className={cn('hidden items-center md:inline-flex', isDock ? 'gap-0.5' : 'gap-1')}>
          {divider}
          <button
            type="button"
            onClick={navigateWorkspaces}
            title={t('pelago.quotaBar.openWorkspacesTip', 'Switch to Project Workspaces')}
            className={cn(
              pillClass,
              'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            )}
          >
            <FolderGit2 className="size-3 shrink-0" aria-hidden />
            <span className="tabular-nums">
              {t('pelago.quotaBar.workspacesCount', '{{count}} workspaces', { count: repoCount })}
            </span>
          </button>
        </span>
      ) : null}

      {showHost ? (
        <span
          className={cn(
            'items-center',
            hasRemoteHosts ? 'inline-flex' : 'hidden lg:inline-flex',
            isDock ? 'gap-0.5' : 'gap-1'
          )}
        >
          {divider}
          {hostNode ?? (
            <button
              type="button"
              onClick={() => openQuotaSettingsPane('servers')}
              title={t('ztc.statusBar.localHostTip', 'Running locally · Click to connect remote hosts')}
              className={cn(
                pillClass,
                'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
              )}
            >
              <Laptop className="size-3 shrink-0" aria-hidden />
              <span>{t('ztc.statusBar.localHost', 'Local')}</span>
            </button>
          )}
        </span>
      ) : null}
    </div>
  )
}
