import { useEffect, useMemo, useState } from 'react'
import { BarChart3, Bot, Check, ChevronDown, Clock, Coins, GitPullRequest } from 'lucide-react'
import { useAppStore } from '../../store'
import {
  hasAnyEnabledExternalAgents,
  isStatsUsageTabAllowedByPelagoPolicy
} from '../../../../shared/agent-launch/catalog/pelago-external-agent-policy'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { StatCard } from './StatCard'
import { ClaudeUsagePane } from './ClaudeUsagePane'
import { CodexUsagePane } from './CodexUsagePane'
import { GrokUsagePane } from './GrokUsagePane'
import { OpenCodeUsagePane } from './OpenCodeUsagePane'
import { MuseUsagePane } from './MuseUsagePane'
import { UsageOverviewPane } from './UsageOverviewPane'
import { PelagoStatsFinopsSection } from './PelagoStatsFinopsSection'
import {
  StatsHostCaption,
  StatsHostScope,
  StatsHostTooOldNotice,
  type StatsHost
} from './StatsHostScope'
import { usageHostKey } from '../../store/slices/usage/usage-host'
import type { StatsHostUsageSupport } from '../../store/slices/process-stats/stats'
import { ClaudeUsageLoadingState } from './ClaudeUsageLoadingState'
import { Button } from '../ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '../ui/dropdown-menu'
import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
export { getStatsPaneSearchEntries } from './stats-search'

function formatDuration(ms: number): string {
  if (ms <= 0) {
    return '0m'
  }

  const totalMinutes = Math.floor(ms / 60_000)
  const totalHours = Math.floor(totalMinutes / 60)
  const totalDays = Math.floor(totalHours / 24)
  const remainingHours = totalHours % 24
  const remainingMinutes = totalMinutes % 60

  if (totalDays > 0) {
    return `${totalDays}d ${remainingHours}h`
  }
  if (totalHours > 0) {
    return `${totalHours}h ${remainingMinutes}m`
  }
  return `${totalMinutes}m`
}

function formatTrackingSince(
  timestamp: number | null,
  t: Translate = translate,
  intlLocale: string = getIntlLocale()
): string {
  if (!timestamp) {
    return ''
  }
  const date = new Date(timestamp)
  return t('auto.components.stats.StatsPane.trackingSince', 'Tracking since {{value0}}', {
    value0: date.toLocaleDateString(intlLocale, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    })
  })
}

type UsageTab = 'pelago' | 'overview' | 'claude' | 'codex' | 'opencode' | 'muse' | 'grok'

const USAGE_ANALYTICS_OPTIONS = [
  {
    id: 'pelago',
    get label() {
      return translate('pelago.stats.tabPelagoFabric', 'Pelago Direct & Model Routing Center')
    }
  },
  {
    id: 'overview',
    get label() {
      return translate('auto.components.stats.StatsPane.b2cf4310ce', 'Overview')
    }
  },
  {
    id: 'claude',
    get label() {
      return translate('auto.components.stats.StatsPane.85457c02fe', 'Claude')
    }
  },
  {
    id: 'codex',
    get label() {
      return translate('auto.components.stats.StatsPane.7d26110cea', 'Codex')
    }
  },
  {
    id: 'opencode',
    get label() {
      return translate('auto.components.stats.StatsPane.1e696db2f6', 'OpenCode')
    }
  },
  {
    id: 'muse',
    get label() {
      return translate('auto.lib.agent.catalog.muse_label', 'Muse')
    }
  },
  {
    id: 'grok',
    get label() {
      return translate('auto.components.stats.StatsPane.grokUsageTab', 'Grok')
    }
  }
] as const satisfies readonly { id: UsageTab; label: string }[]

function UsageAnalyticsOptionIcon({ tab }: { tab: UsageTab }): React.JSX.Element {
  if (tab === 'pelago') {
    return <Coins className="size-3.5 text-muted-foreground" />
  }
  if (tab === 'overview') {
    return <BarChart3 className="size-3.5 text-muted-foreground" />
  }
  return <AgentIcon agent={tab} size={14} />
}

const LOCAL_STATS_HOST: StatsHost = { target: { kind: 'local' }, name: null }

/** Stats & Usage for the host picked in Settings; this computer when none is. */
export function StatsPane({ host = LOCAL_STATS_HOST }: { host?: StatsHost }): React.JSX.Element {
  return (
    <StatsHostScope host={host}>
      {(usageSupport, view) => (
        <StatsPaneContent
          key={usageHostKey(host.target)}
          hostTarget={host.target}
          hostName={host.name}
          usageSupport={usageSupport}
          view={view}
        />
      )}
    </StatsHostScope>
  )
}

function StatsPaneContent({
  hostTarget,
  hostName,
  usageSupport,
  view
}: {
  hostTarget: RuntimeClientTarget
  hostName: string | null
  usageSupport: StatsHostUsageSupport
  /** The store's view of this host; a new one (contact returned) reads it again. */
  view: number
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const summary = useAppStore((s) => s.statsSummary)
  const fetchStatsSummary = useAppStore((s) => s.fetchStatsSummary)
  const recordFeatureInteraction = useAppStore((s) => s.recordFeatureInteraction)
  const enabledExternalAgents = useAppStore((s) => s.settings?.pelagoEnabledExternalAgents)
  const hasExternalAgents = hasAnyEnabledExternalAgents(enabledExternalAgents)
  const [activeUsageTab, setActiveUsageTab] = useState<UsageTab>('pelago')
  // Under Plan A, Pelago Direct & Model Fabric FinOps is always primary; external CLI transcript tabs show only when opted in.
  const usageOptions = useMemo(() => {
    const allowedExternalTabs = USAGE_ANALYTICS_OPTIONS.filter((option) => {
      if (option.id === 'pelago' || option.id === 'overview') {
        return false
      }
      if (hostName && option.id === 'grok') {
        return false
      }
      return isStatsUsageTabAllowedByPelagoPolicy(option.id, enabledExternalAgents)
    })
    return [
      USAGE_ANALYTICS_OPTIONS[0],
      ...(allowedExternalTabs.length > 0
        ? [USAGE_ANALYTICS_OPTIONS[1], ...allowedExternalTabs]
        : [])
    ]
  }, [enabledExternalAgents, hostName])
  const activeUsageOption =
    usageOptions.find((option) => option.id === activeUsageTab) ?? usageOptions[0]

  useEffect(() => {
    recordFeatureInteraction('usage-tracking')
  }, [recordFeatureInteraction])

  useEffect(() => {
    void fetchStatsSummary()
  }, [view, fetchStatsSummary])

  return (
    <div className="@container space-y-5">
      {hostName ? <StatsHostCaption name={hostName} /> : null}
      {summary &&
      (summary.totalAgentsSpawned > 0 || summary.totalPRsCreated > 0 || hasExternalAgents) ? (
        <div className="space-y-3">
          {summary.totalAgentsSpawned === 0 && summary.totalPRsCreated === 0 ? (
            <div className="flex min-h-[8rem] items-center justify-center rounded-lg border border-dashed border-border/60 bg-card/30 text-sm text-muted-foreground">
              {t(
                'auto.components.stats.StatsPane.73ed07859c',
                'Start your first agent to begin tracking'
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 @sm:grid-cols-3">
                <StatCard
                  label={t('auto.components.stats.StatsPane.9dbec9e675', 'Agents spawned')}
                  value={summary.totalAgentsSpawned.toLocaleString(intlLocale)}
                  icon={<Bot className="size-4" />}
                />
                <StatCard
                  label={t('auto.components.stats.StatsPane.1c96f433e2', 'Time agents worked')}
                  value={formatDuration(summary.totalAgentTimeMs)}
                  icon={<Clock className="size-4" />}
                />
                <StatCard
                  label={t('auto.components.stats.StatsPane.a58aba506f', 'PRs created')}
                  value={summary.totalPRsCreated.toLocaleString(intlLocale)}
                  icon={<GitPullRequest className="size-4" />}
                />
              </div>
              {formatTrackingSince(summary.firstEventAt, t, intlLocale) && (
                <p className="px-1 text-xs text-muted-foreground">
                  {formatTrackingSince(summary.firstEventAt, t, intlLocale)}
                </p>
              )}
            </>
          )}
        </div>
      ) : null}

      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <h3 className="text-sm font-semibold text-foreground">
              {activeUsageOption.id === 'pelago'
                ? t('pelago.stats.tabPelagoFabric', 'Pelago Direct & Model Routing Center')
                : t('auto.components.stats.StatsPane.c79f073d4c', 'Usage Analytics')}
            </h3>
            {!hasExternalAgents ? (
              <p className="text-2xs text-muted-foreground">
                {t(
                  'pelago.stats.zeroCliSubtitle',
                  'Tracks Pelago Direct and Model Routing Center usage & FinOps cost (external CLI tabs appear automatically if enabled in Settings → Agents).'
                )}
              </p>
            ) : null}
          </div>
          {usageOptions.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="usage-provider-select"
                  aria-label={t(
                    'auto.components.stats.StatsPane.42d3e0bdf7',
                    'Usage analytics provider: {{value0}}',
                    { value0: activeUsageOption.label }
                  )}
                  className="min-w-36 justify-between"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <UsageAnalyticsOptionIcon tab={activeUsageOption.id} />
                    <span className="truncate">{activeUsageOption.label}</span>
                  </span>
                  <ChevronDown className="ml-1 size-3.5 text-muted-foreground" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                {usageOptions.map((option) => (
                  <DropdownMenuItem key={option.id} onSelect={() => setActiveUsageTab(option.id)}>
                    <span className="flex min-w-0 items-center gap-2">
                      <UsageAnalyticsOptionIcon tab={option.id} />
                      <span className="truncate">{option.label}</span>
                    </span>
                    <Check
                      className={`ml-auto size-3.5 ${
                        activeUsageOption.id === option.id ? 'opacity-100' : 'opacity-0'
                      }`}
                      aria-hidden
                    />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>

        {/* Mount only the active panel to avoid hidden layout/focus churn jittering the scroll-tracked settings page. */}
        <div key={view}>
          {activeUsageOption.id === 'pelago' ? (
            <PelagoStatsFinopsSection target={hostTarget} refreshSeq={view} />
          ) : usageSupport === 'checking' ? (
            // Panes would start reads before the host says whether it can answer them.
            <ClaudeUsageLoadingState title={activeUsageOption.label} />
          ) : usageSupport === 'unsupported' && hostName ? (
            <StatsHostTooOldNotice name={hostName} />
          ) : activeUsageOption.id === 'overview' ? (
            <UsageOverviewPane />
          ) : activeUsageOption.id === 'claude' ? (
            <ClaudeUsagePane />
          ) : activeUsageOption.id === 'codex' ? (
            <CodexUsagePane />
          ) : activeUsageOption.id === 'opencode' ? (
            <OpenCodeUsagePane />
          ) : activeUsageOption.id === 'muse' ? (
            <MuseUsagePane />
          ) : (
            <GrokUsagePane />
          )}
        </div>
      </div>
    </div>
  )
}
