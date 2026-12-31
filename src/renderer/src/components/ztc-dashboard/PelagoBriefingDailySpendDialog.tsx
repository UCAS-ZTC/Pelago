// Daily spend breakdown dialog (Mon-Sun table + subscription calls + link to Model Routing Center).
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { formatFinopsUsd } from '../pelago-org/use-pelago-finops-preview'
import type { BriefingSpendViewModel } from './pelago-briefing-spend-model'

export function PelagoBriefingDailySpendDialog({
  open,
  viewModel,
  onOpenChange,
  onOpenModelRegistry
}: {
  open: boolean
  viewModel: BriefingSpendViewModel
  onOpenChange: (open: boolean) => void
  onOpenModelRegistry: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!open) {
    return null
  }
  const usdPrefix = viewModel.allEstimated ? '~' : ''

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        size="list"
        data-pelago-briefing-daily-spend-dialog=""
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden sm:max-w-xl"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {t('pelago.briefing.spend.dailyDialogTitle', 'Daily spend breakdown')}
          </DialogTitle>
          <DialogDescription>
            {viewModel.mode === 'daily'
              ? t(
                  'pelago.briefing.spend.dailyDialogDesc',
                  'Local daily totals (USD) comparing this week with last week.'
                )
              : t(
                  'pelago.briefing.spend.legacyFallbackNote',
                  'This host only reports a 7-day rolling total. Update the host to view daily breakdown.'
                )}
          </DialogDescription>
        </DialogHeader>

        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
          {viewModel.mode === 'daily' && viewModel.dailyRows.length > 0 ? (
            <table className="w-full border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">
                    {t('pelago.briefing.spend.table.day', 'Day')}
                  </th>
                  <th className="py-2 pr-3 font-medium">
                    {t('pelago.briefing.spend.lastWeek', 'Last week')}
                  </th>
                  <th className="py-2 pr-3 font-medium">
                    {t('pelago.briefing.spend.thisWeek', 'This week')}
                  </th>
                  <th className="py-2 font-medium">
                    {t('pelago.briefing.spend.table.notes', 'Notes')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {viewModel.dailyRows.map((row) => (
                  <tr key={row.dayKey || row.dayLabel}>
                    <td
                      className={
                        row.isToday
                          ? 'py-2 pr-3 font-semibold text-primary'
                          : 'py-2 pr-3 text-foreground'
                      }
                    >
                      {row.dayLabel}
                    </td>
                    <td className="py-2 pr-3 text-muted-foreground">
                      {formatFinopsUsd(row.lastWeekUsd)}
                    </td>
                    <td className="py-2 pr-3 font-medium text-foreground">
                      {row.isFuture || row.thisWeekUsd === null
                        ? '—'
                        : row.thisWeekUnmeteredCalls > 0 &&
                            row.thisWeekCalls === row.thisWeekUnmeteredCalls
                          ? '—'
                          : `${usdPrefix}${formatFinopsUsd(row.thisWeekUsd)}`}
                    </td>
                    <td className="py-2 text-2xs text-muted-foreground">
                      {row.isFuture
                        ? ''
                        : [
                            row.thisWeekUnmeteredCalls > 0
                              ? t('pelago.briefing.spend.table.subCalls', '{{count}} subscription', {
                                  count: row.thisWeekUnmeteredCalls
                                })
                              : null,
                            row.thisWeekUnpricedCalls > 0
                              ? t('pelago.briefing.spend.table.unpricedCalls', '{{count}} unpriced', {
                                  count: row.thisWeekUnpricedCalls
                                })
                              : null
                          ]
                            .filter(Boolean)
                            .join(' · ') || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
              {viewModel.subscriptionOnly
                ? t(
                    'pelago.briefing.spend.subscriptionOnlyLine',
                    '{{count}} subscription calls, not billed in USD',
                    { count: viewModel.thisWeekUnmeteredCalls }
                  )
                : t('pelago.briefing.spend.legacyTotalLine', 'Last 7 days total: {{usd}}', {
                    usd: `${usdPrefix}${formatFinopsUsd(viewModel.thisWeekUsd)}`
                  })}
            </div>
          )}

          {viewModel.thisWeekUnmeteredCalls > 0 ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'pelago.briefing.spend.subscriptionExtraLine',
                'Plus {{count}} subscription calls, not billed in USD',
                { count: viewModel.thisWeekUnmeteredCalls }
              )}
            </p>
          ) : null}

          {viewModel.thisWeekUnpricedCalls > 0 ? (
            <p className="text-xs text-muted-foreground">
              {t(
                'pelago.briefing.spend.unpricedHonestNote',
                '{{count}} calls had no model price set and are not included in the dollar total.',
                { count: viewModel.thisWeekUnpricedCalls }
              )}
            </p>
          ) : null}
        </div>

        <DialogFooter
          className="shrink-0"
          start={
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                onOpenChange(false)
                onOpenModelRegistry()
              }}
            >
              <span>
                {t('pelago.briefing.spend.openFullModels', 'Open full bill in Model Routing Center')}
              </span>
              <ArrowRight className="size-3.5" aria-hidden />
            </Button>
          }
        >
          <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            {t('auto.components.ui.sheet.1189e9fe0a', 'Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
