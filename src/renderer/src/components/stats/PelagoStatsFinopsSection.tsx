// Real Pelago Direct & Model Fabric FinOps analytics view for Settings -> Stats.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  Coins,
  Cpu,
  Layers,
  Loader2,
  RefreshCw,
  ShieldAlert,
  TrendingDown
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { fetchPelagoModelFinopsSummary } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { PELAGO_DIRECT_UNASSIGNED_BOT_ID } from '../../../../shared/ztc-bots/pelago-finops-roi'
import { FINOPS_PERIODS, type FinopsPeriod } from '../../../../shared/ztc-bots/pelago-finops-period'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import {
  formatHonestFinopsSavings,
  formatTransparentFinopsHeadline
} from '@/components/pelago-org/pelago-finops-display'
import { finopsPeriodLabel } from '@/components/pelago-org/pelago-finops-period-label'
import { PelagoModelRoutingTracePanel } from '@/components/pelago-org/PelagoModelRoutingTracePanel'
import {
  formatStatsCompactTokens,
  PelagoStatsFinopsBreakdowns,
  type BreakdownModelRow
} from './PelagoStatsFinopsBreakdowns'
import { StatCard } from './StatCard'

export function PelagoStatsFinopsSection({
  target,
  refreshSeq = 0
}: {
  target: RuntimeClientTarget
  refreshSeq?: number
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const bots = useBots()
  const botNameById = useMemo(() => new Map(bots.map((bot) => [bot.id, bot.name])), [bots])
  const [period, setPeriod] = useState<FinopsPeriod>('week')
  const [scope, setScope] = useState<'all' | 'company' | 'engineering'>('company')
  const [data, setData] = useState<PelagoModelFinopsSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)
  const seqRef = useRef(0)

  const envId = target.kind === 'environment' ? target.environmentId : null
  const stableTarget = useMemo<RuntimeClientTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const targetKey = envId ?? 'local'
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey)
  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey)
    setData(null)
    setError(null)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadSummary = useCallback(
    async (days: FinopsPeriod, nextScope: 'all' | 'company' | 'engineering') => {
      const seq = ++seqRef.current
      setLoading(true)
      setError(null)
      await runWithFinally(
        async () => {
          try {
            const res = await fetchPelagoModelFinopsSummary(
              { period: days, scope: nextScope, includeRecentRoutes: true },
              stableTarget
            )
            if (!mountedRef.current || seqRef.current !== seq) {
              return
            }
            setData(res)
          } catch (err: unknown) {
            if (!mountedRef.current || seqRef.current !== seq) {
              return
            }
            const msg = err instanceof Error ? err.message : String(err)
            setError(
              /method_not_found|unknown method/i.test(msg)
                ? t(
                    'ztc.finops.upgradeRequired',
                    'This remote host needs Pelago v0.0.4 or newer to show model use.'
                  )
                : msg ||
                    t('pelago.stats.finopsLoadFailed', 'Could not load Model Routing Center FinOps.')
            )
          }
        },
        () => {
          if (mountedRef.current && seqRef.current === seq) {
            setLoading(false)
          }
        }
      )
    },
    [stableTarget, t]
  )

  useEffect(() => {
    void loadSummary(period, scope)
  }, [loadSummary, refreshSeq, scope, period])

  const totalCacheRead = data?.totalCacheReadTokens ?? 0
  const totalTokens = data ? data.totalInputTokens + data.totalOutputTokens + totalCacheRead : 0
  const headline = useMemo(
    () => (data ? formatTransparentFinopsHeadline(data, t) : null),
    [data, t]
  )
  const savings = useMemo(() => (data ? formatHonestFinopsSavings(data, t) : null), [data, t])
  const sortedModels = useMemo<BreakdownModelRow[]>(() => {
    if (!data) {
      return []
    }
    if (data.byModel && data.byModel.length > 0) {
      return [...data.byModel].toSorted((a, b) => b.calls - a.calls)
    }
    return [...data.byAgent]
      .toSorted((a, b) => b.calls - a.calls)
      .map((row) => ({ ...row, model: row.agent }))
  }, [data])
  const sortedBots = useMemo(
    () => (data ? [...data.byBot].toSorted((a, b) => b.calls - a.calls) : []),
    [data]
  )

  const displayBotLabel = (botId: string, fallbackName?: string): string => {
    if (botId === '__engineering__') {
      return t('pelago.stats.engineeringMode', 'Engineering Mode (IDE)')
    }
    if (botId === PELAGO_DIRECT_UNASSIGNED_BOT_ID) {
      return t('pelago.stats.directUnassigned', 'Direct IDE / Unassigned')
    }
    return fallbackName ?? botNameById.get(botId) ?? botId
  }

  const handleOpenModelRouting = (): void => {
    const store = useAppStore.getState()
    store.closeSettingsPage()
    store.openZtcDashboardPage('shared', { sharedTab: 'models' })
  }

  const savingsStatLabel =
    savings?.kind === 'single_model'
      ? t('pelago.finops.savings.singleModelStatLabel', 'Tier savings · Multi-tier off')
      : savings?.kpiCaption
        ? `${t('pelago.stats.kpiSavings', 'Est. savings')} · ${savings.kpiCaption}`
        : t('pelago.stats.kpiSavings', 'Est. savings')

  return (
    <div className="@container space-y-4" data-pelago-stats-finops="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <p className="text-xs text-muted-foreground">
            {t(
              'pelago.stats.finopsSubtitle',
              'Live Pelago Direct & Model Routing Center call volume, token usage, API spend, and routing savings.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label={t('pelago.finops.scope.aria', 'Usage scope')}
            className="inline-flex rounded-md border border-border bg-background p-0.5"
          >
            {(['all', 'company', 'engineering'] as const).map((itemScope) => (
              <button
                key={itemScope}
                type="button"
                data-pelago-stats-scope={itemScope}
                aria-pressed={scope === itemScope}
                onClick={() => {
                  if (itemScope !== scope) {
                    setData(null)
                    setError(null)
                    setScope(itemScope)
                  }
                }}
                className={
                  scope === itemScope
                    ? 'rounded-sm bg-accent px-2 py-0.5 text-2xs font-medium text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    : 'rounded-sm px-2 py-0.5 text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
                }
              >
                {itemScope === 'all'
                  ? t('pelago.finops.scope.all', 'All')
                  : itemScope === 'company'
                    ? t('pelago.finops.scope.company', 'Company')
                    : t('pelago.finops.scope.engineeringShort', 'Engineering')}
              </button>
            ))}
          </div>
          <div
            role="group"
            aria-label={t('ztc.finops.windowAria', 'Time window')}
            className="inline-flex rounded-md border border-border bg-background p-0.5"
          >
            {FINOPS_PERIODS.map((days) => (
              <button
                key={days}
                type="button"
                aria-pressed={period === days}
                onClick={() => setPeriod(days)}
                className={
                  period === days
                    ? 'rounded-sm bg-accent px-2 py-0.5 text-2xs font-medium text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    : 'rounded-sm px-2 py-0.5 text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
                }
              >
                {finopsPeriodLabel(days, t)}
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={loading}
            aria-label={t('ztc.finops.refreshAria', 'Refresh model use')}
            onClick={() => void loadSummary(period, scope)}
          >
            <RefreshCw
              className={loading ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'}
              aria-hidden
            />
          </Button>
        </div>
      </div>

      {loading && !data ? (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-card/50 px-4 py-6 text-xs text-muted-foreground">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
          <span>{t('ztc.finops.loading', 'Loading model usage metrics…')}</span>
        </div>
      ) : error && !data ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void loadSummary(period, scope)}
          >
            {t('ztc.shared.retry', 'Retry')}
          </Button>
        </div>
      ) : data ? (
        <>
          {error ? (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/8 px-3 py-2 text-xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]"
            >
              <span>{error}</span>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => void loadSummary(period, scope)}
              >
                {t('ztc.shared.retry', 'Retry')}
              </Button>
            </div>
          ) : null}
          {data.budgetAlerts.length > 0 ? (
            <div className="space-y-1.5">
              {data.budgetAlerts.map((alert) => {
                const name = displayBotLabel(alert.botId, alert.botName)
                return (
                  <div
                    key={alert.botId}
                    role="status"
                    className={
                      alert.hardLocked
                        ? 'flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]'
                        : 'flex items-start gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-foreground'
                    }
                  >
                    {alert.hardLocked ? (
                      <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    ) : (
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    )}
                    <span className="min-w-0">
                      {alert.hardLocked
                        ? t(
                            'pelago.stats.hardLockedBanner',
                            '{{bot}} reached hard budget cap — new requests are blocked until spend resets or caps are raised.',
                            { bot: name }
                          )
                        : t(
                            'ztc.finops.softWarnBanner',
                            '{{bot}} exceeded soft budget warning threshold.',
                            { bot: name }
                          )}
                    </span>
                  </div>
                )
              })}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @3xl:grid-cols-4">
            <StatCard
              label={t('pelago.stats.kpiCalls', 'Model calls')}
              value={data.totalCalls.toLocaleString(intlLocale)}
              icon={<Cpu className="size-4" />}
            />
            <StatCard
              label={
                totalCacheRead > 0
                  ? `${t('pelago.stats.kpiTokens', 'Total tokens')} (${t('pelago.stats.cacheHitHint', '{{cached}} cache', { cached: formatStatsCompactTokens(totalCacheRead) })})`
                  : t('pelago.stats.kpiTokens', 'Total tokens')
              }
              value={formatStatsCompactTokens(totalTokens)}
              icon={<Layers className="size-4" />}
            />
            <StatCard
              label={
                headline && headline.secondaryBadges.length > 0
                  ? `${headline.primaryBasisLabel} · ${headline.secondaryBadges.map((b) => b.text).join(' · ')}`
                  : (headline?.primaryBasisLabel ?? t('pelago.finops.basis.measured', 'Actual cost'))
              }
              value={headline?.primaryValue ?? '$0.00'}
              icon={<Coins className="size-4" />}
            />
            <StatCard
              label={savingsStatLabel}
              value={savings?.statCardValue ?? '0%'}
              icon={<TrendingDown className="size-4" />}
            />
          </div>

          {data.totalCalls === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border/70 bg-card/30 px-4 py-4">
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                {t(
                  'ztc.finops.empty',
                  'No model usage recorded in this period yet. Usage appears here automatically after employees complete chats or tasks.'
                )}
              </p>
              <Button type="button" variant="outline" size="xs" onClick={handleOpenModelRouting}>
                <span>{t('pelago.accounts.openModelFabric', 'Open Model Routing Center')}</span>
                <ArrowRight className="size-3" aria-hidden />
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <PelagoModelRoutingTracePanel data={data} botNameById={botNameById} />
              <PelagoStatsFinopsBreakdowns
                sortedModels={sortedModels}
                sortedBots={sortedBots}
                displayBotLabel={displayBotLabel}
              />
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}
