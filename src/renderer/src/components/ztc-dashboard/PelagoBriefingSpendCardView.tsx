// Presentational view for Briefing Home Card 3 ("Spend & Anomalies"): today/week USD, Mon-Sun stretching chart, offline states, and max-2 grounded alerts.
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Loader2,
  RefreshCw,
  TrendingUp,
  Wallet,
  WifiOff
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { formatFinopsUsd } from '../pelago-org/use-pelago-finops-preview'
import { ZtcInteractiveChart } from './ZtcInteractiveChart'
import type {
  BriefingSpendAnomaly,
  BriefingSpendViewModel
} from './pelago-briefing-spend-model'

const SPEND_CHART_COLOR_VARS = ['var(--split-divider)', 'var(--primary)'] as const

function AnomalyRow({
  anomaly,
  onClick
}: {
  anomaly: BriefingSpendAnomaly
  onClick: () => void
}): React.JSX.Element {
  const Icon = anomaly.kind === 'spend_spike' ? TrendingUp : AlertTriangle
  const iconClass =
    anomaly.severity === 'danger'
      ? 'mt-0.5 size-4.5 shrink-0 text-destructive'
      : anomaly.severity === 'warn'
        ? 'mt-0.5 size-4.5 shrink-0 text-status-warning-text'
        : 'mt-0.5 size-4.5 shrink-0 text-primary'

  return (
    <div
      data-pelago-briefing-anomaly={anomaly.kind}
      className="flex min-h-[58px] min-w-0 items-center gap-3 py-2"
    >
      <Icon className={iconClass} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="break-words text-[13px] font-semibold text-foreground @[30rem]:text-sm @[80rem]/briefing-board:text-[15px]">
          {anomaly.title}
        </div>
        <div className="mt-0.5 break-words text-xs text-muted-foreground @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm">
          {anomaly.meta}
        </div>
      </div>
      <button
        type="button"
        onClick={onClick}
        className="inline-flex min-h-[30px] shrink-0 cursor-pointer items-center gap-0.5 rounded-[7px] px-1.5 text-xs text-primary transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm"
      >
        <span>{anomaly.actionLabel}</span>
        <ChevronRight className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}

export function PelagoBriefingSpendCardView({
  viewModel,
  offline = false,
  hasLoaded = true,
  loading,
  error,
  onOpenDailyDetails,
  onClickAnomaly,
  onRetry
}: {
  viewModel: BriefingSpendViewModel
  offline?: boolean
  hasLoaded?: boolean
  loading: boolean
  error: string | null
  onOpenDailyDetails: () => void
  onClickAnomaly: (anomaly: BriefingSpendAnomaly) => void
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const title = t('pelago.briefing.spend.title', 'Spend & anomalies')
  const usdPrefix = viewModel.allEstimated ? '~' : ''
  const showOfflineEmpty = offline && !hasLoaded && !viewModel.hasAnyUsage
  const showOfflineCached = offline && (hasLoaded || viewModel.hasAnyUsage)

  const deltaLabel =
    viewModel.deltaUsd === 0
      ? t('pelago.briefing.spend.deltaFlat', 'Same as last week so far')
      : viewModel.deltaUsd > 0
        ? t('pelago.briefing.spend.deltaMore', '{{diff}} more than last week so far', {
            diff: formatFinopsUsd(viewModel.deltaUsd)
          })
        : t('pelago.briefing.spend.deltaLess', '{{diff}} less than last week so far', {
            diff: formatFinopsUsd(Math.abs(viewModel.deltaUsd))
          })

  const anomaliesBlock =
    viewModel.anomalies.length === 0 ? (
      <div
        data-pelago-briefing-anomalies="clear"
        className="flex items-center gap-2 border-t border-border py-5 text-sm text-muted-foreground"
      >
        <CheckCircle2 className="size-4.5 shrink-0 text-status-success" aria-hidden />
        <span>{t('pelago.briefing.spend.noAnomalies', 'No anomalies')}</span>
      </div>
    ) : (
      <div
        data-pelago-briefing-anomalies="active"
        className="flex flex-col gap-1 border-t border-border pt-4 pb-2"
      >
        <h4 className="text-sm font-semibold text-foreground @[64rem]/briefing-board:text-[15px]">
          {t('pelago.briefing.spend.attentionHeading', 'Worth checking')}
        </h4>
        <div className="flex flex-col">
          {viewModel.anomalies.map((anomaly) => (
            <AnomalyRow
              key={anomaly.id}
              anomaly={anomaly}
              onClick={() => onClickAnomaly(anomaly)}
            />
          ))}
        </div>
      </div>
    )

  return (
    <section
      aria-label={title}
      data-pelago-briefing-card="spend"
      className="pelago-surface-card @container flex min-w-0 flex-col rounded-[14px] border border-border bg-card px-3.5 shadow-xs @[64rem]/briefing-board:px-4 @[80rem]/briefing-board:px-[21px]"
    >
      <div className="flex min-h-[50px] shrink-0 items-center justify-between gap-2 py-2.5 @[64rem]/briefing-board:min-h-[62px]">
        <div className="flex items-center gap-2.5">
          <Wallet className="size-5 shrink-0 text-primary" aria-hidden />
          <h3 className="text-base font-semibold tracking-tight text-foreground @[64rem]/briefing-board:text-[17px] @[80rem]/briefing-board:text-[18px]">
            {title}
          </h3>
        </div>
        {!error && !showOfflineEmpty && viewModel.hasAnyUsage ? (
          <button
            type="button"
            data-pelago-spend-daily-btn=""
            onClick={onOpenDailyDetails}
            className="inline-flex min-h-[30px] shrink-0 cursor-pointer items-center gap-0.5 rounded-[7px] px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm"
          >
            <span>{t('pelago.briefing.spend.dailyDetails', 'Daily breakdown')}</span>
            <ChevronRight className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>

      {showOfflineCached ? (
        <div
          role="status"
          data-pelago-briefing-offline-cached=""
          className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground"
        >
          <WifiOff className="size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">
            {t('pelago.briefing.offline.cachedNotice', 'Offline — showing last loaded data')}
          </span>
        </div>
      ) : null}

      {error && viewModel.hasAnyUsage && !offline ? (
        <div
          role="status"
          data-pelago-briefing-spend-partial-error=""
          className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/[0.06] px-3 py-1.5 text-xs text-destructive"
        >
          <span className="min-w-0 truncate">
            {t('pelago.briefing.spend.loadFailed', 'Could not load spend and anomalies')}
          </span>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            {t('ztc.commandCenter.retry', 'Retry')}
          </Button>
        </div>
      ) : null}

      {showOfflineEmpty ? (
        <div
          data-pelago-briefing-card-state="offline"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground"
        >
          <WifiOff className="size-6" aria-hidden />
          <p className="text-sm font-semibold text-foreground">
            {t('pelago.briefing.offline.empty', 'Offline — will appear when reconnected')}
          </p>
        </div>
      ) : loading && !viewModel.hasAnyUsage && !error ? (
        <div
          data-pelago-briefing-card-state="loading"
          aria-busy="true"
          className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground"
        >
          <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
          <p className="text-xs">
            {t('pelago.briefing.spend.loading', 'Loading spend and anomalies…')}
          </p>
        </div>
      ) : error && !viewModel.hasAnyUsage ? (
        <div
          role="alert"
          data-pelago-briefing-card-state="error"
          className="flex flex-1 flex-col items-center justify-center gap-2.5 py-10 text-center text-muted-foreground"
        >
          <AlertTriangle className="size-6 text-destructive" aria-hidden />
          <p className="text-sm font-semibold text-foreground">
            {t('pelago.briefing.spend.loadFailed', 'Could not load spend and anomalies')}
          </p>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            <RefreshCw className="size-3.5" aria-hidden />
            <span>{t('ztc.commandCenter.retry', 'Retry')}</span>
          </Button>
        </div>
      ) : !viewModel.hasAnyUsage ? (
        <div
          data-pelago-briefing-card-state="empty"
          className="flex flex-1 flex-col justify-between"
        >
          <div className="flex flex-1 flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground">
            <Wallet className="size-6" aria-hidden />
            <p className="text-sm font-semibold text-foreground">
              {t('pelago.briefing.spend.empty', 'No spend recorded yet')}
            </p>
          </div>
          {anomaliesBlock}
        </div>
      ) : (
        <div
          data-pelago-briefing-card-state="ready"
          className="flex flex-1 flex-col justify-between gap-3"
        >
          <div className="flex flex-col gap-2">
            {viewModel.mode === 'daily' ? (
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm">
                    {t('pelago.briefing.spend.today', 'Today')}
                  </span>
                  <strong
                    data-pelago-spend-today=""
                    className="text-[22px] leading-7 font-semibold tracking-tight text-foreground tabular-nums @[30rem]:text-[26px] @[30rem]:leading-[34px]"
                  >
                    {viewModel.subscriptionOnly || viewModel.todaySubscriptionOnly
                      ? '—'
                      : `${usdPrefix}${formatFinopsUsd(viewModel.todayUsd)}`}
                  </strong>
                </div>

                <span className="h-[43px] w-px shrink-0 bg-border" aria-hidden />

                <div className="flex min-w-0 flex-col gap-1">
                  <span className="text-xs text-muted-foreground @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm">
                    {t('pelago.briefing.spend.thisWeek', 'This week')}
                  </span>
                  <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <strong
                      data-pelago-spend-week=""
                      className="text-[22px] leading-7 font-semibold tracking-tight text-foreground tabular-nums @[30rem]:text-[26px] @[30rem]:leading-[34px]"
                    >
                      {viewModel.subscriptionOnly
                        ? '—'
                        : `${usdPrefix}${formatFinopsUsd(viewModel.thisWeekUsd)}`}
                    </strong>
                    {!viewModel.subscriptionOnly ? (
                      <span
                        data-pelago-spend-delta=""
                        className="text-xs text-muted-foreground tabular-nums @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm"
                      >
                        {deltaLabel}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm">
                  {t('pelago.briefing.spend.last7dFallback', 'Last 7 days')}
                </span>
                <strong
                  data-pelago-spend-week=""
                  className="text-[22px] leading-7 font-semibold tracking-tight text-foreground tabular-nums @[30rem]:text-[26px] @[30rem]:leading-[34px]"
                >
                  {viewModel.subscriptionOnly
                    ? '—'
                    : `${usdPrefix}${formatFinopsUsd(viewModel.thisWeekUsd)}`}
                </strong>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'pelago.briefing.spend.legacyFallbackNote',
                    'This host only reports a 7-day rolling total. Update the host to view daily breakdown.'
                  )}
                </p>
              </div>
            )}

            {viewModel.thisWeekUnmeteredCalls > 0 ? (
              <p
                data-pelago-spend-subscription-line=""
                className="text-xs text-muted-foreground tabular-nums @[64rem]/briefing-board:text-[13px] @[80rem]/briefing-board:text-sm"
              >
                {t(
                  'pelago.briefing.spend.subscriptionExtraLine',
                  'Your subscription was used {{count}} times, not counted in dollars',
                  { count: viewModel.thisWeekUnmeteredCalls }
                )}
              </p>
            ) : null}

            {viewModel.thisWeekUnpricedCalls > 0 ? (
              <p
                data-pelago-spend-unpriced-note=""
                className="text-2xs text-muted-foreground tabular-nums"
              >
                {t(
                  'pelago.briefing.spend.unpricedHonestNote',
                  '{{count}} calls had no model price set and are not included in the dollar total.',
                  { count: viewModel.thisWeekUnpricedCalls }
                )}
              </p>
            ) : viewModel.allEstimated ? (
              <p
                data-pelago-spend-estimated-note=""
                className="text-2xs text-muted-foreground"
              >
                {t(
                  'pelago.briefing.spend.allEstimatedNote',
                  'Estimated from token counts (actual provider billing unavailable).'
                )}
              </p>
            ) : viewModel.thisWeekEstimatedUsd > 0 ? (
              <p
                data-pelago-spend-estimated-note=""
                className="text-2xs text-muted-foreground tabular-nums"
              >
                {t(
                  'pelago.briefing.spend.partialEstimatedNote',
                  'Includes about {{usd}} estimated from token counts.',
                  { usd: formatFinopsUsd(viewModel.thisWeekEstimatedUsd) }
                )}
              </p>
            ) : null}
          </div>

          {viewModel.mode === 'daily' && !viewModel.subscriptionOnly && viewModel.chartSeries.length > 0 ? (
            <div data-pelago-spend-chart="" className="my-2 flex min-h-[160px] flex-1 flex-col">
              <ZtcInteractiveChart
                chartType="bar"
                compact
                fillHeight
                niceTicks
                hideZeroBars
                height={200}
                valuePrefix="$"
                formatValue={formatFinopsUsd}
                seriesColorVars={SPEND_CHART_COLOR_VARS}
                highlightCategory={viewModel.todayLabel}
                legendPosition="top"
                hideHeaderHint
                series={viewModel.chartSeries}
                onSelectPoint={() => onOpenDailyDetails()}
              />
            </div>
          ) : null}

          {anomaliesBlock}
        </div>
      )}
    </section>
  )
}
