// Model/provider and AI-employee breakdown cards for PelagoStatsFinopsSection.
import { Users } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { FinopsTranslateFn } from '@/components/pelago-org/pelago-finops-display'
import { tuiAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type {
  PelagoModelBreakdownRow,
  PelagoModelFinopsSummary
} from '../../../../shared/ztc-bots/pelago-model-finops-types'

export type BreakdownModelRow = PelagoModelBreakdownRow & { cacheReadTokens?: number }

export function formatStatsUsd(value: number): string {
  if (!Number.isFinite(value) || value === 0) {
    return '$0.00'
  }
  return value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`
}

export function formatStatsCompactTokens(total: number): string {
  if (total >= 1_000_000) {
    return `${(total / 1_000_000).toFixed(1)}M`
  }
  if (total >= 1_000) {
    return `${(total / 1_000).toFixed(1)}k`
  }
  return String(total)
}

function formatRowSpendBasis(
  row: {
    measuredCostUsd: number
    estimatedCostUsd: number
    unmeteredCalls?: number
    localFreeCalls?: number
  },
  t: FinopsTranslateFn
): string {
  const parts: string[] = []
  if (row.measuredCostUsd > 0) {
    parts.push(`${formatStatsUsd(row.measuredCostUsd)} ${t('pelago.finops.basis.measuredShort', 'actual')}`)
  }
  if (row.estimatedCostUsd > 0) {
    parts.push(`~${formatStatsUsd(row.estimatedCostUsd)} ${t('pelago.finops.basis.estimatedShort', 'est.')}`)
  }
  if ((row.unmeteredCalls ?? 0) > 0) {
    parts.push(t('pelago.finops.basis.unmeteredShort', '{{count}} subscription', { count: row.unmeteredCalls ?? 0 }))
  }
  if ((row.localFreeCalls ?? 0) > 0) {
    parts.push(t('pelago.finops.basis.localFree', 'Local / Free'))
  }
  return parts.length > 0 ? parts.join(' · ') : '$0.00'
}

export function PelagoStatsFinopsBreakdowns({
  sortedModels,
  sortedBots,
  displayBotLabel
}: {
  sortedModels: readonly BreakdownModelRow[]
  sortedBots: readonly PelagoModelFinopsSummary['byBot'][number][]
  displayBotLabel: (botId: string, fallbackName?: string) => string
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const maxModelCalls = Math.max(1, ...sortedModels.map((row) => row.calls))
  const maxBotCalls = Math.max(1, ...sortedBots.map((row) => row.calls))

  return (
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
                ? ` (${t('pelago.stats.cacheHitHint', '{{cached}} cache', { cached: formatStatsCompactTokens(rowCacheRead) })})`
                : ''
            const rowCostLabel = formatRowSpendBasis(row, t)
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
                    {`${row.calls.toLocaleString(intlLocale)} · ${formatStatsCompactTokens(rowTokens)}${rowCacheHint} · ${rowCostLabel}`}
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
              const rowCostLabel = formatRowSpendBasis(row, t)
              const widthPct = Math.max(4, Math.round((row.calls / maxBotCalls) * 100))
              return (
                <div key={row.botId} className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-foreground" title={label}>
                      {label}
                    </span>
                    <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
                      {`${row.calls.toLocaleString(intlLocale)} · ${rowCostLabel}`}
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
  )
}
