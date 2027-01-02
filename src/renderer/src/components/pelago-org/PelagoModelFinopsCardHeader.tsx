// Header controls (scope selector, window selector, clear ledger confirmation, refresh) for PelagoModelFinopsCard.
import { Coins, Loader2, RefreshCw, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { FINOPS_PERIODS, type FinopsPeriod } from '../../../../shared/ztc-bots/pelago-finops-period'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { finopsPeriodLabel } from './pelago-finops-period-label'

export function PelagoModelFinopsCardHeader({
  data,
  scope,
  period,
  offline,
  isLoading,
  confirmClear,
  clearing,
  onScopeChange,
  onPeriodChange,
  onConfirmClearChange,
  onClearLedger,
  onRefresh
}: {
  data: PelagoModelFinopsSummary | null
  scope: 'all' | 'company' | 'engineering'
  period: FinopsPeriod
  offline: boolean
  isLoading: boolean
  confirmClear: boolean
  clearing: boolean
  onScopeChange: (next: 'all' | 'company' | 'engineering') => void
  onPeriodChange: (next: FinopsPeriod) => void
  onConfirmClearChange: (next: boolean) => void
  onClearLedger: () => void
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CardHeader>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Coins className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <CardTitle>{t('ztc.finops.title', 'Model use and cost')}</CardTitle>
            {data && data.failoverCalls > 0 ? (
              <Badge variant="outline">
                <span className="tabular-nums text-3xs">
                  {t('ztc.finops.failoversBadge', '{{count}} auto-switches', {
                    count: data.failoverCalls
                  })}
                </span>
              </Badge>
            ) : null}
            {data && (data.escalationCalls ?? 0) > 0 ? (
              <Badge variant="secondary">
                <span className="tabular-nums text-3xs">
                  {t('pelago.finops.escalationsBadge', '{{count}} escalated', {
                    count: data.escalationCalls ?? 0
                  })}
                </span>
              </Badge>
            ) : null}
          </div>
          <CardDescription>
            {t(
              'ztc.finops.desc',
              'See how often models were called, what it cost and how much was saved by giving simple work to cheaper models.'
            )}
          </CardDescription>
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
                data-pelago-finops-scope={itemScope}
                disabled={clearing || offline}
                aria-pressed={scope === itemScope}
                onClick={() => onScopeChange(itemScope)}
                className={
                  scope === itemScope
                    ? 'rounded-sm bg-accent px-2 py-0.5 text-3xs font-medium text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    : 'rounded-sm px-2 py-0.5 text-3xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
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
                disabled={clearing || offline}
                aria-pressed={period === days}
                onClick={() => onPeriodChange(days)}
                className={
                  period === days
                    ? 'rounded-sm bg-accent px-2 py-0.5 text-3xs font-medium text-accent-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring'
                    : 'rounded-sm px-2 py-0.5 text-3xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
                }
              >
                {finopsPeriodLabel(days, t)}
              </button>
            ))}
          </div>
          {data && data.totalCalls > 0 ? (
            confirmClear ? (
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="destructive"
                  disabled={clearing || offline}
                  onClick={onClearLedger}
                >
                  {clearing ? (
                    <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                  ) : null}
                  <span>{t('pelago.finops.confirmClear', 'Confirm clear')}</span>
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={clearing}
                  onClick={() => onConfirmClearChange(false)}
                >
                  <span>{t('pelago.common.cancel', 'Cancel')}</span>
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={isLoading || clearing || offline}
                onClick={() => onConfirmClearChange(true)}
              >
                <Trash2 className="size-3" aria-hidden="true" />
                <span>{t('pelago.finops.clearBtn', 'Clear history')}</span>
              </Button>
            )
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={isLoading || offline}
            aria-label={t('ztc.finops.refreshAria', 'Refresh model use')}
            onClick={onRefresh}
          >
            <RefreshCw
              className={
                isLoading ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'
              }
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>
    </CardHeader>
  )
}
