// Single quiet horizontal status strip merging host readiness & live event counts on Pelago Home.
import { Activity, Bot as BotIcon, Crown, Globe, Plug, Zap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useGoogleHost } from '@/components/bots/google/google-connect-client'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { openToolsPage } from '@/components/settings/navigation/open-tools-page'
import { showPelagoPlace } from '@/pelago-shell/pelago-page-places'
import { usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import { useMcpServers, useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoSystemStatusStrip({
  hostId,
  target,
  variant = 'strip',
  botCount,
  chiefName,
  pendingApprovalCount,
  activeRuleCount,
  recentEventCount,
  onNavigateSection
}: {
  hostId?: string
  target: ZtcCardsRuntimeTarget
  variant?: 'strip' | 'tiles'
  botCount: number
  chiefName: string | null
  pendingApprovalCount: number
  activeRuleCount: number
  recentEventCount: number
  onNavigateSection: (section: ZtcDashboardSection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const stableTarget = useStableMcpTarget(target)
  const { list: mcpList } = useMcpServers(stableTarget)
  const google = useGoogleHost(stableTarget)

  const mcpLoading = mcpList === null
  const mcpCount = mcpList?.servers.length ?? 0
  const googleLoading = google.status === 'loading'
  const googleReady = google.status === 'ready' && google.google.accounts.length > 0

  const webClient = isWebClientLocation()
  const openBotSettings = () => {
    if (webClient) {
      showPelagoPlace('defaults')
      return
    }
    const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
    openSettingsTarget({ pane: 'bots', repoId: null, hostScope: stableTarget })
    openSettingsPage()
  }

  if (variant === 'tiles') {
    const tiles = [
      {
        id: 'bots',
        label: t('ztc.home.status.tileBots', 'Employees'),
        value: String(botCount),
        badge: pendingApprovalCount > 0 ? pendingApprovalCount : null,
        icon: BotIcon,
        wellClass: 'bg-primary/10 text-primary',
        onClick: () => onNavigateSection('org')
      },
      {
        id: 'mcp',
        label: t('ztc.home.status.tileMcp', 'Shared tools'),
        value: mcpLoading ? '…' : String(mcpCount),
        badge: null,
        icon: Plug,
        wellClass: 'bg-ztc-chart-2/12 text-ztc-chart-2',
        onClick: () => openToolsPage({ target: stableTarget })
      },
      {
        id: 'rules',
        label: t('ztc.home.status.tileRules', 'Event rules on'),
        value: String(activeRuleCount),
        badge: null,
        icon: Zap,
        wellClass: 'bg-ztc-chart-3/12 text-ztc-chart-3',
        onClick: () => onNavigateSection('events')
      },
      {
        id: 'events',
        label: t('ztc.home.status.tileEvents', 'Recent event records'),
        value: String(recentEventCount),
        badge: null,
        icon: Activity,
        wellClass: 'bg-ztc-chart-4/12 text-ztc-chart-4',
        onClick: () => onNavigateSection('events')
      }
    ]
    return (
      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-2 @[28rem]/rail-page:grid-cols-4 @[68rem]/rail-page:grid-cols-2">
          {tiles.map((tile) => {
            const Icon = tile.icon
            return (
              <button
                key={tile.id}
                type="button"
                onClick={tile.onClick}
                className="pelago-surface-card flex cursor-pointer items-center gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 text-left shadow-xs transition-colors outline-none hover:border-primary/35 hover:bg-accent/55 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
              >
                <span
                  className={`flex size-7 shrink-0 items-center justify-center rounded-lg ${tile.wellClass}`}
                  aria-hidden
                >
                  <Icon className="size-3.5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-3xs text-muted-foreground">{tile.label}</span>
                  <span className="flex items-center gap-1.5 text-base leading-tight font-semibold text-foreground tabular-nums">
                    <span>{tile.value}</span>
                    {tile.badge !== null ? <Badge variant="default">{tile.badge}</Badge> : null}
                  </span>
                </span>
              </button>
            )
          })}
        </div>
        {googleReady || googleLoading ? (
          <div className="flex items-center justify-between gap-1 rounded-lg border border-border/80 bg-muted/25 px-2 py-1">
            <Button size="xs" variant="ghost" onClick={openBotSettings}>
              <Globe
                className={googleReady ? 'size-3 text-ztc-chart-2' : 'size-3 text-muted-foreground'}
              />
              <span className="truncate">
                {googleLoading
                  ? t('ztc.commandCenter.readiness.loadingGoogle', 'Checking Google…')
                  : t('ztc.commandCenter.readiness.googleReady', 'Google Shared Ready')}
              </span>
            </Button>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg border border-border bg-muted/20 px-3 py-1.5">
      <Button size="xs" variant="ghost" onClick={() => onNavigateSection('org')}>
        <Crown
          className={chiefName ? 'size-3.5 text-ztc-chart-3' : 'size-3.5 text-muted-foreground'}
        />
        <span>
          {chiefName
            ? t('ztc.commandCenter.readiness.chiefReady', '{{label}}: {{name}}', {
                label: terms.chiefLabel,
                name: chiefName
              })
            : t('ztc.commandCenter.readiness.assignChief', 'Assign {{label}}', {
                label: terms.chiefLabel
              })}
        </span>
        {pendingApprovalCount > 0 ? (
          <Badge variant="default">
            {pendingApprovalCount}
            <span className="sr-only">
              {` ${t('ztc.org.strip.pending', '{{count}} pending approval', {
                count: pendingApprovalCount
              })}`}
            </span>
          </Badge>
        ) : null}
      </Button>

      <Button size="xs" variant="ghost" onClick={() => onNavigateSection('org')}>
        <BotIcon className="size-3.5 text-muted-foreground" />
        <span>
          {t('ztc.commandCenter.readiness.bots', '{{count}} employees', { count: botCount })}
        </span>
      </Button>

      <Button size="xs" variant="ghost" onClick={() => openToolsPage({ target: stableTarget })}>
        <Plug className="size-3.5 text-muted-foreground" />
        <span>
          {mcpLoading
            ? t('ztc.commandCenter.readiness.loadingMcp', 'Loading MCP…')
            : t('ztc.commandCenter.readiness.sharedMcp', '{{count}} Shared MCPs', {
                count: mcpCount
              })}
        </span>
      </Button>

      {googleReady ? (
        <Button size="xs" variant="ghost" onClick={openBotSettings}>
          <Globe className="size-3.5 text-ztc-chart-2" />
          <span>{t('ztc.commandCenter.readiness.googleReady', 'Google Shared Ready')}</span>
        </Button>
      ) : null}

      <Button size="xs" variant="ghost" onClick={() => onNavigateSection('events')}>
        <Zap className="size-3.5 text-muted-foreground" />
        <span>
          {t('ztc.home.status.rulesAndEvents', '{{rules}} event rules · {{events}} event records', {
            rules: activeRuleCount,
            events: recentEventCount
          })}
        </span>
      </Button>
    </div>
  )
}
