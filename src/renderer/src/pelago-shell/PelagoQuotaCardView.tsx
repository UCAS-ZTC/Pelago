// Presentational card view and service rows for Pelago's left-sidebar model quota card.
import React from 'react'
import { AlertTriangle, ChevronRight, Gauge, MoreHorizontal } from 'lucide-react'
import { ProviderIcon } from '@/components/status-bar/usage/provider-usage-panel'
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { UsagePercentageDisplay } from '../../../shared/agent-usage/display/usage-percentage-display'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type {
  PelagoQuotaCardModel,
  PelagoQuotaHeadingKind,
  PelagoQuotaRowModel
} from './pelago-quota-card-model'
import { QuotaActionsMenuContent } from './PelagoQuotaCompactTriggers'

function resolveHeadingText(headingKind: PelagoQuotaHeadingKind, t: Translate): string {
  switch (headingKind) {
    case 'empty':
      return t('pelago.quotaCard.titleEmpty', 'Model quota')
    case 'payg':
      return t('pelago.quotaCard.payAsYouGo', 'Pay as you go')
    case 'used':
      return t('pelago.quotaCard.titleUsed', 'Used quota')
    case 'remaining':
      return t('pelago.quotaCard.titleRemaining', 'Remaining')
  }
}

function buildWindowRowAriaLabel(
  row: PelagoQuotaRowModel,
  display: UsagePercentageDisplay,
  t: Translate
): string {
  const windowName = row.windowLabel ?? ''
  const pct = String(row.displayedPercent ?? 0)
  const metricText =
    display === 'used'
      ? t('pelago.quotaCard.ariaMetricUsed', '{{window}} {{percent}}% used', {
          window: windowName,
          percent: pct
        })
      : t('pelago.quotaCard.ariaMetricRemaining', '{{window}} {{percent}}% remaining', {
          window: windowName,
          percent: pct
        })
  const flag =
    row.kind === 'exhausted'
      ? t('pelago.quotaCard.exhaustedShort', 'Limit reached')
      : row.kind === 'low'
        ? t('pelago.quotaCard.runningLow', 'Running low')
        : null
  return [row.name, metricText.trim(), flag, row.resetTitle].filter(Boolean).join(', ')
}

function QuotaServiceRow({
  row,
  display,
  isRefreshing,
  onOpenDetails,
  onRetry,
  onSignIn
}: {
  row: PelagoQuotaRowModel
  display: UsagePercentageDisplay
  isRefreshing: boolean
  onOpenDetails: () => void
  onRetry: () => void
  onSignIn: (provider: ProviderRateLimits['provider']) => void
}): React.JSX.Element {
  const t = useTranslate()

  if (row.kind === 'normal' || row.kind === 'low' || row.kind === 'exhausted') {
    const isWarn = row.kind === 'low' || row.kind === 'exhausted'
    const barWidth = Math.max(0, Math.min(100, row.barPercent ?? 0))
    const metricTitle =
      row.kind === 'exhausted'
        ? t('pelago.quotaCard.exhaustedShort', 'Limit reached')
        : row.kind === 'low'
          ? t('pelago.quotaCard.runningLow', 'Running low')
          : display === 'used'
            ? t('pelago.quotaCard.titleUsed', 'Used quota')
            : t('pelago.quotaCard.titleRemaining', 'Remaining')
    return (
      <button
        type="button"
        data-pelago-quota-row={row.provider}
        data-pelago-quota-state={row.kind}
        onClick={onOpenDetails}
        aria-label={buildWindowRowAriaLabel(row, display, t)}
        className="relative flex h-[35px] w-full cursor-pointer items-center gap-[7px] rounded-md pb-[5px] text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
      >
        <span className="inline-flex size-4 shrink-0 items-center justify-center">
          <ProviderIcon provider={row.provider} size={16} />
        </span>
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-card-foreground">
          {row.name}
        </span>
        <span
          title={metricTitle}
          className={cn(
            'inline-flex shrink-0 items-center gap-[3px] text-[13px] leading-[18px] font-semibold tabular-nums',
            isWarn ? 'pelago-quota-warn-text' : 'text-card-foreground'
          )}
        >
          {row.kind === 'low' ? <AlertTriangle className="size-3.5 shrink-0" aria-hidden /> : null}
          <span>{`${row.displayedPercent ?? 0}%`}</span>
          {row.kind === 'exhausted' ? (
            <span className="text-2xs font-semibold">
              {t('pelago.quotaCard.exhaustedShort', 'Limit reached')}
            </span>
          ) : null}
        </span>
        {row.resetShort ? (
          <span
            title={row.resetTitle ?? undefined}
            className="shrink-0 text-right text-2xs leading-[17px] text-muted-foreground tabular-nums"
          >
            {row.resetShort}
          </span>
        ) : null}
        <span
          aria-hidden
          className="pelago-quota-track pointer-events-none absolute right-0 bottom-[3px] left-[23px]"
        >
          <span
            className={cn(
              'pelago-quota-fill block motion-reduce:transition-none',
              isWarn && 'pelago-quota-fill-warn'
            )}
            style={{ width: `${barWidth}%` }}
          />
        </span>
      </button>
    )
  }

  if (row.kind === 'error') {
    return (
      <div
        data-pelago-quota-row={row.provider}
        data-pelago-quota-state="error"
        className="flex h-[35px] w-full items-center gap-1.5"
      >
        <button
          type="button"
          onClick={onOpenDetails}
          title={row.errorDetail ?? undefined}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-[7px] rounded-md py-1 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
        >
          <span className="inline-flex size-4 shrink-0 items-center justify-center">
            <ProviderIcon provider={row.provider} size={16} />
          </span>
          <span className="shrink-0 text-xs font-medium text-card-foreground">{row.name}</span>
          <span className="pelago-quota-warn-text ml-auto min-w-0 truncate text-right text-2xs">
            {row.statusText}
          </span>
        </button>
        {row.canRetry ? (
          <button
            type="button"
            data-pelago-quota-retry={row.provider}
            disabled={isRefreshing}
            onClick={onRetry}
            className="inline-flex h-[26px] shrink-0 cursor-pointer items-center rounded-md px-1.5 text-xs font-semibold text-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-wait disabled:opacity-50 motion-reduce:transition-none"
          >
            {isRefreshing
              ? t('pelago.quotaCard.retrying', 'Retrying…')
              : t('pelago.quotaCard.retry', 'Retry')}
          </button>
        ) : null}
      </div>
    )
  }

  if (row.kind === 'sign-in') {
    return (
      <div
        data-pelago-quota-row={row.provider}
        data-pelago-quota-state="sign-in"
        className="flex h-[35px] w-full items-center gap-1.5"
      >
        <button
          type="button"
          onClick={onOpenDetails}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-[7px] rounded-md py-1 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
        >
          <span className="inline-flex size-4 shrink-0 items-center justify-center">
            <ProviderIcon provider={row.provider} size={16} />
          </span>
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-card-foreground">
            {row.name}
          </span>
          <span className="shrink-0 text-2xs text-muted-foreground">{row.statusText}</span>
        </button>
        <button
          type="button"
          data-pelago-quota-signin={row.provider}
          onClick={() => onSignIn(row.provider)}
          className="inline-flex h-[26px] shrink-0 cursor-pointer items-center rounded-md px-1.5 text-xs font-semibold text-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
        >
          {t('pelago.quotaCard.signIn', 'Sign in')}
        </button>
      </div>
    )
  }

  return (
    <button
      type="button"
      data-pelago-quota-row={row.provider}
      data-pelago-quota-state={row.kind}
      onClick={onOpenDetails}
      className="flex h-[35px] w-full cursor-pointer items-center gap-[7px] rounded-md text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
    >
      <span className="inline-flex size-4 shrink-0 items-center justify-center">
        <ProviderIcon provider={row.provider} size={16} />
      </span>
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-card-foreground">
        {row.name}
      </span>
      {row.statusText ? (
        <span className="shrink-0 text-2xs text-muted-foreground">{row.statusText}</span>
      ) : null}
      {row.balanceText ? (
        <span className="shrink-0 text-xs font-semibold text-card-foreground tabular-nums">
          {row.balanceText}
        </span>
      ) : null}
    </button>
  )
}

export function PelagoQuotaCardView({
  model,
  display,
  isReading = false,
  emptyNote = null,
  isRefreshing,
  actionsMenuOpen,
  onActionsMenuOpenChange,
  onOpenDetails,
  onRetry,
  onSignIn,
  onAddService,
  onHide,
  onOpenSettings,
  renderHeaderTrigger
}: {
  model: PelagoQuotaCardModel
  display: UsagePercentageDisplay
  /** The first reading is under way: no rows yet does not mean there is no service. */
  isReading?: boolean
  /** Said instead of asking for a service when connected ones simply have no quota. */
  emptyNote?: string | null
  isRefreshing: boolean
  actionsMenuOpen: boolean
  onActionsMenuOpenChange: (open: boolean) => void
  onOpenDetails: () => void
  onRetry: () => void
  onSignIn: (provider: ProviderRateLimits['provider']) => void
  onAddService: () => void
  onHide: () => void
  onOpenSettings: () => void
  renderHeaderTrigger: (button: React.ReactElement) => React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const heading = resolveHeadingText(model.headingKind, t)

  const handleContextMenu: React.MouseEventHandler<HTMLDivElement> = (event) => {
    event.preventDefault()
    onActionsMenuOpenChange(true)
  }

  const handleKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      event.preventDefault()
      onActionsMenuOpenChange(true)
    }
  }

  const headerButton = (
    <button
      type="button"
      data-pelago-quota-open=""
      className="flex h-[28px] min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-0.5 text-left text-[13px] font-semibold text-card-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
    >
      <Gauge className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="truncate">{heading}</span>
      {model.hiddenCount > 0 ? (
        <span
          data-pelago-quota-more-count=""
          className="ml-auto inline-flex shrink-0 items-center gap-0.5 text-2xs font-medium text-primary tabular-nums"
        >
          <span>
            {t('pelago.quotaCard.moreCount', '{{count}} more', { count: model.hiddenCount })}
          </span>
          <ChevronRight className="size-3.5 shrink-0" aria-hidden />
        </span>
      ) : (
        <ChevronRight className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      )}
    </button>
  )

  return (
    <div
      role="group"
      data-pelago-quota-card=""
      aria-label={t('pelago.quotaCard.groupAria', 'Model quota')}
      onContextMenu={handleContextMenu}
      onKeyDown={handleKeyDown}
      className="pelago-quota-card w-full text-xs select-none"
    >
      <div className="-mr-1 flex h-[30px] items-center gap-1">
        {renderHeaderTrigger(headerButton)}
        <DropdownMenu open={actionsMenuOpen} onOpenChange={onActionsMenuOpenChange} modal={false}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-pelago-quota-more=""
              aria-label={t('pelago.quotaCard.moreActionsAria', 'More quota actions')}
              title={t('pelago.quotaCard.moreActionsAria', 'More quota actions')}
              className="inline-flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <QuotaActionsMenuContent onHide={onHide} onOpenSettings={onOpenSettings} />
        </DropdownMenu>
      </div>

      {model.visibleRows.length === 0 && isReading ? (
        <div data-pelago-quota-reading="" className="flex h-[35px] items-center">
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {t('pelago.quotaCard.loading', 'Loading…')}
          </span>
        </div>
      ) : model.visibleRows.length === 0 ? (
        <div
          data-pelago-quota-empty=""
          className="flex h-[35px] items-center justify-between gap-2"
        >
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {emptyNote ?? t('pelago.quotaCard.emptyText', 'No model services yet')}
          </span>
          {emptyNote === null ? (
            <button
              type="button"
              data-pelago-quota-add-service=""
              onClick={onAddService}
              className="inline-flex h-[26px] shrink-0 cursor-pointer items-center rounded-md bg-primary px-2 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 motion-reduce:transition-none"
            >
              {t('pelago.quotaCard.addService', 'Add service')}
            </button>
          ) : null}
        </div>
      ) : (
        model.visibleRows.map((row) => (
          <QuotaServiceRow
            key={row.provider}
            row={row}
            display={display}
            isRefreshing={isRefreshing}
            onOpenDetails={onOpenDetails}
            onRetry={onRetry}
            onSignIn={onSignIn}
          />
        ))
      )}
    </div>
  )
}
