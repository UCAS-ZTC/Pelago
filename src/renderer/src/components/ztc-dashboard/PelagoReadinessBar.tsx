// Compact Pelago readiness bar surfacing live Bot, Chief/Org, Host MCP, Google, and Event Rule status at a glance.
import { Bot as BotIcon, Compass, Crown, Globe, Plug, Sparkles, Zap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useGoogleHost } from '@/components/bots/google/google-connect-client'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import { openMcpServersSettings } from '../settings/navigation/open-mcp-servers-settings'
import { useMcpServers, useStableMcpTarget } from '../settings/mcp-servers/use-mcp-servers'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function PelagoReadinessBar({
  target,
  activeSection,
  botCount,
  chiefName,
  pendingApprovalCount,
  activeRuleCount,
  onNavigateSection,
  onOpenWelcome
}: {
  target: ZtcCardsRuntimeTarget
  activeSection?: ZtcDashboardSection
  botCount: number
  chiefName?: string | null
  pendingApprovalCount?: number
  activeRuleCount: number
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenWelcome: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const stableTarget = useStableMcpTarget(target)
  const { list: mcpList } = useMcpServers(stableTarget)
  const google = useGoogleHost(stableTarget)

  const mcpLoading = mcpList === null
  const mcpCount = mcpList?.servers.length ?? 0
  const googleLoading = google.status === 'loading'
  const googleReady = google.status === 'ready' && google.google.accounts.length > 0

  const openBotSettings = () => {
    const { openSettingsTarget, openSettingsPage } = useAppStore.getState()
    openSettingsTarget({ pane: 'bots', repoId: null, hostScope: stableTarget })
    openSettingsPage()
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant="ghost" onClick={() => onNavigateSection('org')}>
          <Crown
            className={chiefName ? 'size-3.5 text-ztc-chart-3' : 'size-3.5 text-muted-foreground'}
          />
          <span>
            {chiefName
              ? t('ztc.commandCenter.readiness.chiefReady', 'Chief: {{name}}', { name: chiefName })
              : t('ztc.commandCenter.readiness.assignChief', 'Assign Chief')}
          </span>
          {pendingApprovalCount && pendingApprovalCount > 0 ? (
            <Badge variant="default">{pendingApprovalCount}</Badge>
          ) : null}
        </Button>
        <Button size="xs" variant="ghost" onClick={() => onNavigateSection('shared')}>
          <BotIcon className="size-3.5 text-primary" />
          <span>
            {t('ztc.commandCenter.readiness.bots', '{{count}} Bots', { count: botCount })}
          </span>
        </Button>
        <Button size="xs" variant="ghost" onClick={() => openMcpServersSettings(stableTarget)}>
          <Plug
            className={mcpLoading ? 'size-3.5 text-muted-foreground' : 'size-3.5 text-ztc-chart-2'}
          />
          <span>
            {mcpLoading
              ? t('ztc.commandCenter.readiness.loadingMcp', 'Loading MCP…')
              : t('ztc.commandCenter.readiness.sharedMcp', '{{count}} Shared MCPs', {
                  count: mcpCount
                })}
          </span>
        </Button>
        <Button size="xs" variant="ghost" onClick={openBotSettings}>
          <Globe
            className={googleReady ? 'size-3.5 text-ztc-chart-2' : 'size-3.5 text-muted-foreground'}
          />
          <span>
            {googleLoading
              ? t('ztc.commandCenter.readiness.loadingGoogle', 'Checking Google…')
              : googleReady
                ? t('ztc.commandCenter.readiness.googleReady', 'Google Shared Ready')
                : t('ztc.commandCenter.readiness.googleUnconfigured', 'Google Not Connected')}
          </span>
        </Button>
        <Button size="xs" variant="ghost" onClick={() => onNavigateSection('events')}>
          <Zap className="size-3.5 text-ztc-chart-3" />
          <span>
            {t('ztc.commandCenter.readiness.rulesActive', '{{count}} Active Rules', {
              count: activeRuleCount
            })}
          </span>
        </Button>
      </div>

      <div className="flex items-center gap-1.5">
        <Button size="xs" variant="outline" onClick={onOpenWelcome}>
          <Sparkles className="size-3.5" />
          <span>{t('ztc.commandCenter.guide.replayWelcome', 'Welcome Tour')}</span>
        </Button>
        {activeSection !== 'guide' ? (
          <Button size="xs" variant="secondary" onClick={() => onNavigateSection('guide')}>
            <Compass className="size-3.5" />
            <span>{t('ztc.commandCenter.readiness.openGuide', 'Quick Start')}</span>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
