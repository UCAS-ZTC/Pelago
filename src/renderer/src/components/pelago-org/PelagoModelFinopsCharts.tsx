// Presentational KPI cards, localized budget alert banners, and pure inline <svg> charts for Multi-Model FinOps.
import React, { useMemo } from 'react'
import { AlertTriangle, ShieldAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { tuiAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type {
  PelagoBotBudgetStatus,
  PelagoModelFinopsSummary
} from '../../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoRoutableTier } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  formatHonestFinopsSavings,
  formatTransparentFinopsHeadline
} from './pelago-finops-display'
import { PelagoModelRoutingTracePanel } from './PelagoModelRoutingTracePanel'

const BAR_WIDTH = 240
const BAR_HEIGHT = 12
const MIN_SLICE_WIDTH = 4

const TIER_FILL: Record<PelagoRoutableTier, string> = {
  economy: 'var(--status-success)',
  balanced: 'var(--ztc-chart-1)',
  frontier: 'var(--status-warning-text)'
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

/** Largest-remainder rounding so non-zero tier percentages sum cleanly to 100%. */
function computeTierPercentLabels(
  buckets: PelagoModelFinopsSummary['byTier'],
  totalCalls: number
): Map<PelagoRoutableTier, string> {
  const result = new Map<PelagoRoutableTier, string>()
  if (totalCalls <= 0) {
    for (const b of buckets) {
      result.set(b.tier, '0%')
    }
    return result
  }
  const exact = buckets.map((b) => {
    const raw = (b.calls / totalCalls) * 100
    const floor = Math.floor(raw)
    return { tier: b.tier, calls: b.calls, floor, frac: raw - floor }
  })
  let remainder = 100 - exact.reduce((sum, item) => sum + item.floor, 0)
  const order = [...exact].toSorted((a, b) => b.frac - a.frac)
  const rounded = new Map<PelagoRoutableTier, number>(exact.map((e) => [e.tier, e.floor]))
  for (const item of order) {
    if (remainder <= 0 || item.calls === 0) {
      break
    }
    rounded.set(item.tier, (rounded.get(item.tier) ?? 0) + 1)
    remainder -= 1
  }
  for (const b of buckets) {
    const pct = rounded.get(b.tier) ?? 0
    result.set(b.tier, b.calls > 0 && pct === 0 ? '<1%' : `${pct}%`)
  }
  return result
}

function localizedAlertReasons(
  alert: PelagoBotBudgetStatus,
  t: ReturnType<typeof useTranslate>
): string[] {
  const out: string[] = []
  if (alert.dailyHardUsd !== undefined && alert.dailyUsd >= alert.dailyHardUsd) {
    out.push(
      t('ztc.finops.reason.dailyHardUsd', 'Daily ${{used}} / ${{cap}}', {
        used: alert.dailyUsd.toFixed(2),
        cap: alert.dailyHardUsd
      })
    )
  } else if (alert.dailySoftUsd !== undefined && alert.dailyUsd >= alert.dailySoftUsd) {
    out.push(
      t('ztc.finops.reason.dailySoftUsd', 'Daily ${{used}} (warn ${{cap}})', {
        used: alert.dailyUsd.toFixed(2),
        cap: alert.dailySoftUsd
      })
    )
  }
  if (alert.weeklyHardUsd !== undefined && alert.weeklyUsd >= alert.weeklyHardUsd) {
    out.push(
      t('ztc.finops.reason.weeklyHardUsd', 'Weekly ${{used}} / ${{cap}}', {
        used: alert.weeklyUsd.toFixed(2),
        cap: alert.weeklyHardUsd
      })
    )
  } else if (alert.weeklySoftUsd !== undefined && alert.weeklyUsd >= alert.weeklySoftUsd) {
    out.push(
      t('ztc.finops.reason.weeklySoftUsd', 'Weekly ${{used}} (warn ${{cap}})', {
        used: alert.weeklyUsd.toFixed(2),
        cap: alert.weeklySoftUsd
      })
    )
  }
  if (
    alert.dailyHardQuotaUnits !== undefined &&
    alert.dailyQuotaUnits >= alert.dailyHardQuotaUnits
  ) {
    out.push(
      t('ztc.finops.reason.dailyHardQuota', 'Quota {{used}}x / {{cap}}x', {
        used: alert.dailyQuotaUnits,
        cap: alert.dailyHardQuotaUnits
      })
    )
  } else if (
    alert.dailySoftQuotaUnits !== undefined &&
    alert.dailyQuotaUnits >= alert.dailySoftQuotaUnits
  ) {
    out.push(
      t('ztc.finops.reason.dailySoftQuota', 'Quota {{used}}x (warn {{cap}}x)', {
        used: alert.dailyQuotaUnits,
        cap: alert.dailySoftQuotaUnits
      })
    )
  }
  return out.length > 0 ? out : alert.reasons
}

export function PelagoModelFinopsBody({
  data,
  botNameById
}: {
  data: PelagoModelFinopsSummary
  botNameById: ReadonlyMap<string, string>
}): React.JSX.Element {
  const t = useTranslate()
  const tierSegments = useMemo(() => {
    const active = data.byTier.filter((b) => b.calls > 0)
    if (data.totalCalls === 0 || active.length === 0) {
      return []
    }
    const rawWidths = active.map((b) =>
      Math.max(MIN_SLICE_WIDTH, (b.calls / data.totalCalls) * BAR_WIDTH)
    )
    const sum = rawWidths.reduce((acc, w) => acc + w, 0)
    const scale = sum > 0 ? BAR_WIDTH / sum : 1
    let cursor = 0
    return active.map((bucket, idx) => {
      const width = rawWidths[idx] * scale
      const seg = { ...bucket, x: cursor, width }
      cursor += width
      return seg
    })
  }, [data])

  const tierPctLabels = useMemo(
    () => computeTierPercentLabels(data.byTier, data.totalCalls),
    [data.byTier, data.totalCalls]
  )
  const maxAgentCalls = useMemo(
    () => Math.max(1, ...data.byAgent.map((a) => a.calls)),
    [data.byAgent]
  )
  const tierName = (tier: PelagoRoutableTier): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')
  const totalTokens =
    data.totalInputTokens + data.totalOutputTokens + (data.totalCacheReadTokens ?? 0)
  const headline = useMemo(() => formatTransparentFinopsHeadline(data, t), [data, t])
  const hiddenProviders = Math.max(0, data.byAgent.length - 6)

  return (
    <div className="@container space-y-4">
      {data.budgetAlerts.length > 0 ? (
        <div className="space-y-1.5">
          {data.budgetAlerts.map((alert) => {
            const isHard = alert.hardLocked
            const name = alert.botName ?? botNameById.get(alert.botId) ?? alert.botId
            const reasons = localizedAlertReasons(alert, t)
            return (
              <div
                key={alert.botId}
                role="status"
                className={
                  isHard
                    ? 'flex items-start gap-2 rounded-md border border-destructive/35 bg-destructive/8 px-2.5 py-2 text-2xs text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]'
                    : 'flex items-start gap-2 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-2 text-2xs text-[var(--status-warning-text)]'
                }
              >
                {isHard ? (
                  <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0">
                  <span className="font-medium">
                    {isHard
                      ? t(
                          'ztc.finops.hardLockedBanner',
                          '{{bot}} reached the spending limit and switched to Economy tier automatically.',
                          { bot: name }
                        )
                      : t(
                          'ztc.finops.softWarnBanner',
                          '{{bot}} exceeded soft budget warning threshold.',
                          { bot: name }
                        )}
                  </span>
                  {reasons.length > 0 ? (
                    <span className="ml-1.5 tabular-nums">{reasons.join(' · ')}</span>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 @xs:grid-cols-2 @2xl:grid-cols-4">
        <div className="rounded-lg border border-border/80 bg-background p-2.5">
          <p className="text-3xs text-muted-foreground">
            {t('ztc.finops.kpi.callsTokens', 'Calls / Tokens')}
          </p>
          <p className="mt-1 text-sm font-semibold text-foreground tabular-nums">
            {data.totalCalls}
            <span className="ml-1.5 text-2xs font-normal text-muted-foreground">
              {formatCompactTokens(totalTokens)} {t('ztc.finops.tokensUnit', 'tokens')}
            </span>
          </p>
        </div>
        <div className="rounded-lg border border-border/80 bg-background p-2.5">
          <div className="flex flex-wrap items-center gap-1">
            <p className="text-3xs text-muted-foreground">
              {t('ztc.finops.kpi.measuredCost', 'API Cost')}
            </p>
            <Badge variant={headline.primaryKind === 'measured' ? 'secondary' : 'outline'}>
              <span className="text-3xs">{headline.primaryBasisLabel}</span>
            </Badge>
          </div>
          <p className="mt-1 text-sm font-semibold text-foreground tabular-nums">
            {headline.primaryValue}
          </p>
          {headline.secondaryBadges.length > 0 ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {headline.secondaryBadges.map((badge) => (
                <span
                  key={`${badge.kind}:${badge.text}`}
                  className="text-3xs text-muted-foreground tabular-nums"
                >
                  {badge.text}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        <div className="rounded-lg border border-border/80 bg-background p-2.5">
          <p className="text-3xs text-muted-foreground">
            {t('ztc.finops.kpi.quotaSaved', 'Usage weighted by model tier')}
          </p>
          <p className="mt-1 text-sm font-semibold text-foreground tabular-nums">
            {data.totalQuotaUnits}x
            {data.savedQuotaUnits > 0 ? (
              <span className="ml-1.5 text-3xs font-normal text-[color-mix(in_srgb,var(--status-success)_78%,var(--foreground))]">
                {t('ztc.finops.savedUnits', 'saved {{units}}x', { units: data.savedQuotaUnits })}
              </span>
            ) : null}
          </p>
        </div>
        {(() => {
          const savings = formatHonestFinopsSavings(data, t)
          return (
            <div
              className="rounded-lg border border-border/80 bg-background p-2.5"
              data-pelago-finops-savings-kpi={savings.kind}
            >
              <div className="flex flex-wrap items-center gap-1">
                <p className="text-3xs text-muted-foreground">{savings.kpiHeaderLabel}</p>
                {savings.kind === 'saved' ? (
                  <Badge variant="outline">
                    <span className="text-3xs">{t('ztc.finops.basis.estimated', 'Estimated')}</span>
                  </Badge>
                ) : null}
              </div>
              <p
                className={
                  savings.kind === 'saved'
                    ? 'mt-1 text-sm font-semibold text-[color-mix(in_srgb,var(--status-success)_78%,var(--foreground))] tabular-nums'
                    : savings.kind === 'single_model' || savings.kind === 'unmetered'
                      ? 'mt-1 text-xs font-medium text-muted-foreground'
                      : 'mt-1 text-sm font-semibold text-foreground tabular-nums'
                }
                title={savings.tooltip ?? undefined}
              >
                {savings.kpiValue}
              </p>
              {savings.kpiCaption ? (
                <p className="mt-0.5 text-3xs text-muted-foreground">{savings.kpiCaption}</p>
              ) : null}
            </div>
          )
        })()}
      </div>

      {data.totalCalls === 0 ? (
        <p className="rounded-md border border-dashed border-border/80 px-3 py-5 text-center text-xs text-muted-foreground">
          {t(
            'ztc.finops.empty',
            'No model usage recorded in this period yet. Usage appears here automatically after employees complete chats or tasks.'
          )}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
          <div className="space-y-2">
            <h4 className="text-2xs font-medium text-foreground">
              {t('ztc.finops.tierShare', 'Usage by tier')}
            </h4>
            <svg
              role="img"
              aria-label={t('ztc.finops.tierShareAria', 'Stacked call distribution by tier')}
              viewBox={`0 0 ${BAR_WIDTH} ${BAR_HEIGHT}`}
              preserveAspectRatio="none"
              className="h-3 w-full overflow-hidden rounded-full bg-muted"
            >
              <title>{t('ztc.finops.tierShareAria', 'Stacked call distribution by tier')}</title>
              {tierSegments.map((seg) => (
                <rect
                  key={seg.tier}
                  x={seg.x}
                  y={0}
                  width={seg.width}
                  height={BAR_HEIGHT}
                  fill={TIER_FILL[seg.tier]}
                />
              ))}
            </svg>
            <div className="flex flex-wrap gap-3 text-3xs text-muted-foreground">
              {data.byTier.map((bucket) => (
                <span key={bucket.tier} className="inline-flex items-center gap-1.5 tabular-nums">
                  <span
                    aria-hidden="true"
                    className="size-2 rounded-full"
                    style={{ backgroundColor: TIER_FILL[bucket.tier] }}
                  />
                  <span className="font-medium text-foreground">{tierName(bucket.tier)}</span>
                  <span>
                    {bucket.calls} ({tierPctLabels.get(bucket.tier) ?? '0%'})
                  </span>
                </span>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <h4 className="text-2xs font-medium text-foreground">
              {t('ztc.finops.providerShare', 'Usage by AI program')}
            </h4>
            <div className="space-y-1.5">
              {data.byAgent.slice(0, 6).map((row) => {
                const label = tuiAgentDisplayName(row.agent as never) ?? row.agent
                return (
                  <div
                    key={row.agent}
                    className="grid grid-cols-[minmax(4.25rem,5.5rem)_1fr_2.5rem] items-center gap-2 text-3xs"
                  >
                    <span className="truncate font-medium text-foreground" title={label}>
                      {label}
                    </span>
                    <svg
                      role="img"
                      aria-label={`${label}: ${row.calls}`}
                      viewBox={`0 0 ${BAR_WIDTH} 8`}
                      preserveAspectRatio="none"
                      className="h-2 w-full overflow-hidden rounded-full bg-muted"
                    >
                      <title>{`${label}: ${row.calls}`}</title>
                      <rect
                        x={0}
                        y={0}
                        width={Math.max(MIN_SLICE_WIDTH, (row.calls / maxAgentCalls) * BAR_WIDTH)}
                        height={8}
                        fill="var(--ztc-chart-1)"
                      />
                    </svg>
                    <span className="text-right font-mono text-muted-foreground tabular-nums">
                      {row.calls}
                    </span>
                  </div>
                )
              })}
              {hiddenProviders > 0 ? (
                <p className="text-3xs text-muted-foreground tabular-nums">
                  {t('ztc.finops.moreProviders', '+{{count}} more providers', {
                    count: hiddenProviders
                  })}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      )}
      {data.totalCalls > 0 ? (
        <PelagoModelRoutingTracePanel data={data} botNameById={botNameById} />
      ) : null}
    </div>
  )
}
