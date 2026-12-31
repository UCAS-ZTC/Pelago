// Briefing Home Card 3 ("Spend & Anomalies"): today/week USD, Mon-Sun chart via ZtcInteractiveChart, and max-2 grounded alerts.
import { useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Loader2,
  RefreshCw,
  TrendingUp,
  Wallet
} from 'lucide-react'
import { openAutomationsRunsPage } from '@/components/automations/overview/automatic-work-requests'
import { openBotAutomation } from '@/components/bots/bot-automation-open'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { formatFinopsUsd } from '../pelago-org/use-pelago-finops-preview'
import { PelagoBriefingDailySpendDialog } from './PelagoBriefingDailySpendDialog'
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
      ? 'mt-0.5 size-4 shrink-0 text-destructive'
      : anomaly.severity === 'warn'
        ? 'mt-0.5 size-4 shrink-0 text-status-warning-text'
        : 'mt-0.5 size-4 shrink-0 text-primary'

  return (
    <div
      data-pelago-briefing-anomaly={anomaly.kind}
      className="flex min-w-0 items-start gap-2.5 py-2"
    >
      <Icon className={iconClass} aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="break-words text-sm font-semibold text-foreground">{anomaly.title}</div>
        <div className="mt-0.5 break-words text-xs text-muted-foreground">{anomaly.meta}</div>
      </div>
      <button
        type="button"
        onClick={onClick}
        className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-xs text-primary transition-colors hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
      >
        <span>{anomaly.actionLabel}</span>
        <ChevronRight className="size-3.5" aria-hidden />
      </button>
    </div>
  )
}

export function PelagoBriefingSpendCardView({
  viewModel,
  loading,
  error,
  onOpenDailyDetails,
  onClickAnomaly,
  onRetry
}: {
  viewModel: BriefingSpendViewModel
  loading: boolean
  error: string | null
  onOpenDailyDetails: () => void
  onClickAnomaly: (anomaly: BriefingSpendAnomaly) => void
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const title = t('pelago.briefing.spend.title', 'Spend & anomalies')
  const usdPrefix = viewModel.allEstimated ? '~' : ''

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
        className="flex items-center gap-2 border-t border-border py-4 text-sm text-muted-foreground"
      >
        <CheckCircle2 className="size-4 shrink-0 text-status-success" aria-hidden />
        <span>{t('pelago.briefing.spend.noAnomalies', 'No anomalies')}</span>
      </div>
    ) : (
      <div
        data-pelago-briefing-anomalies="active"
        className="flex flex-col gap-1 border-t border-border pt-3.5 pb-2"
      >
        <h4 className="text-sm font-semibold text-foreground">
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
      className="pelago-surface-card @container flex min-w-0 flex-col rounded-xl border border-border bg-card px-5 shadow-xs"
    >
      <div className="flex min-h-14 shrink-0 items-center justify-between gap-2 py-2.5">
        <div className="flex items-center gap-2">
          <Wallet className="size-4.5 shrink-0 text-primary" aria-hidden />
          <h3 className="text-base font-semibold tracking-tight text-foreground">{title}</h3>
        </div>
        {!error && viewModel.hasAnyUsage ? (
          <button
            type="button"
            data-pelago-spend-daily-btn=""
            onClick={onOpenDailyDetails}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span>{t('pelago.briefing.spend.dailyDetails', 'Daily breakdown')}</span>
            <ChevronRight className="size-3.5" aria-hidden />
          </button>
        ) : null}
      </div>

      {loading && !viewModel.hasAnyUsage && !error ? (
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
      ) : error ? (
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
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs text-muted-foreground">
                    {t('pelago.briefing.spend.today', 'Today')}
                  </span>
                  <strong
                    data-pelago-spend-today=""
                    className="text-2xl leading-tight font-semibold tracking-tight text-foreground tabular-nums"
                  >
                    {viewModel.subscriptionOnly
                      ? '—'
                      : `${usdPrefix}${formatFinopsUsd(viewModel.todayUsd)}`}
                  </strong>
                </div>

                <span className="h-9 w-px shrink-0 bg-border" aria-hidden />

                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-xs text-muted-foreground">
                    {t('pelago.briefing.spend.thisWeek', 'This week')}
                  </span>
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <strong
                      data-pelago-spend-week=""
                      className="text-2xl leading-tight font-semibold tracking-tight text-foreground tabular-nums"
                    >
                      {viewModel.subscriptionOnly
                        ? '—'
                        : `${usdPrefix}${formatFinopsUsd(viewModel.thisWeekUsd)}`}
                    </strong>
                    {!viewModel.subscriptionOnly ? (
                      <span
                        data-pelago-spend-delta=""
                        className="text-xs text-muted-foreground tabular-nums"
                      >
                        {deltaLabel}
                      </span>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                <span className="text-xs text-muted-foreground">
                  {t('pelago.briefing.spend.last7dFallback', 'Last 7 days')}
                </span>
                <strong
                  data-pelago-spend-week=""
                  className="text-2xl leading-tight font-semibold tracking-tight text-foreground tabular-nums"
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
                className="text-xs text-muted-foreground tabular-nums"
              >
                {t(
                  'pelago.briefing.spend.subscriptionExtraLine',
                  'Plus {{count}} subscription calls, not billed in USD',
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
            <div data-pelago-spend-chart="" className="my-1 flex flex-1 flex-col justify-center">
              <ZtcInteractiveChart
                chartType="bar"
                compact
                height={172}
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

export function PelagoBriefingSpendCard({
  hostId,
  viewModel,
  loading,
  error,
  onRetry,
  onOpenModelRegistry
}: {
  hostId: ExecutionHostId
  viewModel: BriefingSpendViewModel
  loading: boolean
  error: string | null
  onRetry: () => void
  onOpenModelRegistry: () => void
}): React.JSX.Element {
  const [dailyOpen, setDailyOpen] = useState(false)

  const handleClickAnomaly = (anomaly: BriefingSpendAnomaly) => {
    if (anomaly.kind === 'failing_schedule') {
      openBotAutomation(hostId, anomaly.automationId, anomaly.runId)
      return
    }
    if (anomaly.kind === 'budget_alert') {
      onOpenModelRegistry()
      return
    }
    openAutomationsRunsPage()
  }

  return (
    <>
      <PelagoBriefingSpendCardView
        viewModel={viewModel}
        loading={loading}
        error={error}
        onOpenDailyDetails={() => setDailyOpen(true)}
        onClickAnomaly={handleClickAnomaly}
        onRetry={onRetry}
      />
      <PelagoBriefingDailySpendDialog
        open={dailyOpen}
        viewModel={viewModel}
        onOpenChange={setDailyOpen}
        onOpenModelRegistry={onOpenModelRegistry}
      />
    </>
  )
}
