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
  TrendingDown,
  Users
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { fetchPelagoModelFinopsSummary } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store/index'
import { tuiAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { PELAGO_DIRECT_UNASSIGNED_BOT_ID } from '../../../../shared/ztc-bots/pelago-finops-roi'
import type {
  PelagoModelBreakdownRow,
  PelagoModelFinopsSummary
} from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { StatCard } from './StatCard'

type BreakdownModelRow = PelagoModelBreakdownRow & { cacheReadTokens?: number }

function formatUsd(value: number): string {
  if (!Number.isFinite(value) || value === 0) {
    return '$0.00'
  }
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`
}

function formatCompactTokens(total: number): string {
  if (total >= 1_000_000) {
    return `${(total / 1_000_000).toFixed(1)}M`
  }
  if (total >= 1_000) {
    return `${(total / 1_000).toFixed(1)}k`
  }
  return String(total)
}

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
  const [windowDays, setWindowDays] = useState<7 | 30>(7)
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

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadSummary = useCallback(
    async (days: 7 | 30) => {
      const seq = ++seqRef.current
      setLoading(true)
      setError(null)
      try {
        const res = await fetchPelagoModelFinopsSummary({ windowDays: days }, stableTarget)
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
                'This remote host needs Pelago v0.0.4 or newer to view model FinOps.'
              )
            : msg || t('pelago.stats.finopsLoadFailed', 'Could not load Model Routing Center FinOps.')
        )
      } finally {
        if (mountedRef.current && seqRef.current === seq) {
          setLoading(false)
        }
      }
    },
    [stableTarget, t]
  )

  useEffect(() => {
    void loadSummary(windowDays)
  }, [loadSummary, refreshSeq, windowDays])

  const totalCacheRead = data?.totalCacheReadTokens ?? 0
  const totalTokens = data ? data.totalInputTokens + data.totalOutputTokens + totalCacheRead : 0
  const totalUsd = data ? data.measuredCostUsd + data.estimatedCostUsd : 0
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
  const maxModelCalls = Math.max(1, ...sortedModels.map((row) => row.calls))
  const maxBotCalls = Math.max(1, ...sortedBots.map((row) => row.calls))

  const displayBotLabel = (botId: string, fallbackName?: string): string => {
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
        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label={t('ztc.finops.windowAria', 'Time window')}
            className="inline-flex rounded-md border border-border bg-background p-0.5"
          >
            {([7, 30] as const).map((days) => (
              <button
                key={days}
                type="button"
                aria-pressed={windowDays === days}
                onClick={() => setWindowDays(days)}
                className={
                  windowDays === days
                    ? 'rounded-sm bg-accent px-2 py-0.5 text-2xs font-medium text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    : 'rounded-sm px-2 py-0.5 text-2xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
                }
              >
                {days === 7 ? t('ztc.finops.days7', '7d') : t('ztc.finops.days30', '30d')}
              </button>
            ))}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            disabled={loading}
            aria-label={t('ztc.finops.refreshAria', 'Refresh FinOps summary')}
            onClick={() => void loadSummary(windowDays)}
          >
            <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden />
          </Button>
        </div>
      </div>

      {loading && !data ? (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-card/50 px-4 py-6 text-xs text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          <span>{t('ztc.finops.loading', 'Loading model usage metrics…')}</span>
        </div>
      ) : error && !data ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-destructive/35 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive"
        >
          <span>{error}</span>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={() => void loadSummary(windowDays)}
          >
            {t('ztc.shared.retry', 'Retry')}
          </Button>
        </div>
      ) : data ? (
        <>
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
                        ? 'flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-3 py-2 text-xs text-destructive'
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
                  ? `${t('pelago.stats.kpiTokens', 'Total tokens')} (${t('pelago.stats.cacheHitHint', '{{cached}} cache', { cached: formatCompactTokens(totalCacheRead) })})`
                  : t('pelago.stats.kpiTokens', 'Total tokens')
              }
              value={formatCompactTokens(totalTokens)}
              icon={<Layers className="size-4" />}
            />
            <StatCard
              label={t('pelago.stats.kpiSpend', 'Total spend')}
              value={formatUsd(totalUsd)}
              icon={<Coins className="size-4" />}
            />
            <StatCard
              label={t('pelago.stats.kpiSavings', 'Est. savings')}
              value={
                data.estimatedSavingsUsd > 0
                  ? `${data.estimatedSavingsPercent}% (${formatUsd(data.estimatedSavingsUsd)})`
                  : `${data.estimatedSavingsPercent}%`
              }
              icon={<TrendingDown className="size-4" />}
            />
          </div>

          {data.totalCalls === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-border/70 bg-card/30 px-4 py-4">
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                {t(
                  'ztc.finops.empty',
                  'No routed model usage recorded in this window yet. Metrics populate automatically as bots complete turns or model subtasks.'
                )}
              </p>
              <Button type="button" variant="outline" size="xs" onClick={handleOpenModelRouting}>
                <span>{t('pelago.accounts.openModelFabric', 'Open Model Routing')}</span>
                <ArrowRight className="size-3" aria-hidden />
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-2">
              <div className="space-y-2.5 rounded-lg border border-border bg-card p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-foreground">
                    {t('pelago.stats.byModelTitle', 'Breakdown by Model / Provider')}
                  </h4>
                  <Badge variant="outline">{sortedModels.length}</Badge>
                </div>
                <div className="space-y-2">
                  {sortedModels.slice(0, 8).map((row) => {
                    const label =
                      row.model === row.agent
                        ? (tuiAgentDisplayName(row.agent as never) ?? row.agent)
                        : row.model
                    const rowCacheRead = row.cacheReadTokens ?? 0
                    const rowTokens = row.inputTokens + row.outputTokens + rowCacheRead
                    const rowCacheHint =
                      rowCacheRead > 0
                        ? ` (${t('pelago.stats.cacheHitHint', '{{cached}} cache', { cached: formatCompactTokens(rowCacheRead) })})`
                        : ''
                    const rowUsd = row.measuredCostUsd + row.estimatedCostUsd
                    const widthPct = Math.max(4, Math.round((row.calls / maxModelCalls) * 100))
                    return (
                      <div key={row.model} className="space-y-1 text-xs">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                          <span
                            className="min-w-36 flex-1 truncate font-medium text-foreground"
                            title={label}
                          >
                            {label}
                          </span>
                          <span
                            className="shrink-0 whitespace-nowrap font-mono text-2xs text-muted-foreground tabular-nums"
                            title={`in ${row.inputTokens.toLocaleString(intlLocale)} · out ${row.outputTokens.toLocaleString(intlLocale)}${rowCacheRead > 0 ? ` · cache ${rowCacheRead.toLocaleString(intlLocale)}` : ''}`}
                          >
                            {`${row.calls.toLocaleString(intlLocale)} · ${formatCompactTokens(rowTokens)}${rowCacheHint} · ${formatUsd(rowUsd)}`}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary/75"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="space-y-2.5 rounded-lg border border-border bg-card p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <Users className="size-3.5 text-muted-foreground" aria-hidden />
                    <h4 className="text-xs font-semibold text-foreground">
                      {t('pelago.stats.byEmployeeTitle', 'Breakdown by AI Employee')}
                    </h4>
                  </div>
                  <Badge variant="outline">{sortedBots.length}</Badge>
                </div>
                {sortedBots.length === 0 ? (
                  <p className="py-2 text-xs text-muted-foreground">
                    {t(
                      'pelago.stats.byEmployeeEmpty',
                      'Per-employee metrics appear here as employees complete Model Routing Center turns.'
                    )}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {sortedBots.slice(0, 8).map((row) => {
                      const label = displayBotLabel(row.botId)
                      const rowUsd = row.measuredCostUsd + row.estimatedCostUsd
                      const widthPct = Math.max(4, Math.round((row.calls / maxBotCalls) * 100))
                      return (
                        <div key={row.botId} className="space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-medium text-foreground" title={label}>
                              {label}
                            </span>
                            <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                              {`${row.calls.toLocaleString(intlLocale)} · ${formatUsd(rowUsd)}`}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary/60"
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  )
}
