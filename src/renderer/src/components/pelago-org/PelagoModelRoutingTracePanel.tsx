// Transparent 4-way cost basis strip, per-taskKind 3-tier routing distribution, and recent routing decision trace.
import { ArrowUpRight, Info, Layers, Route } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import {
  formatFinopsRoutingSourceLabel,
  formatFinopsTaskKindLabel
} from './pelago-finops-display'
import { formatFinopsUsd } from './use-pelago-finops-preview'

export function PelagoModelRoutingTracePanel({
  data,
  botNameById
}: {
  data: PelagoModelFinopsSummary
  botNameById?: ReadonlyMap<string, string>
}): React.JSX.Element {
  const t = useTranslate()
  const tierName = (tier: string): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')

  const measuredCalls = data.measuredCalls ?? 0
  const estimatedCalls = data.estimatedCalls ?? 0
  const unmeteredCalls = data.unmeteredCalls ?? 0
  const localFreeCalls = data.localFreeCalls ?? 0
  const byTaskKind = data.byTaskKind ?? []
  const recentRoutes = data.recentRoutes ?? []

  return (
    <div data-pelago-finops-transparency="" className="space-y-3">
      <div className="grid grid-cols-2 gap-2 @xl:grid-cols-4">
        <div
          data-pelago-finops-basis="measured"
          className="min-w-0 rounded-lg border border-border/80 bg-muted/20 px-2.5 py-2"
        >
          <p className="text-3xs text-muted-foreground">
            {t('pelago.finops.basis.measuredTitle', 'Measured API')}
          </p>
          <p className="mt-0.5 text-xs font-semibold text-foreground tabular-nums">
            {formatFinopsUsd(data.measuredCostUsd)}
          </p>
          <p className="text-3xs text-muted-foreground tabular-nums">
            {t('pelago.finops.basis.callsSub', '{{count}} calls', { count: measuredCalls })}
          </p>
        </div>

        <div
          data-pelago-finops-basis="estimated"
          className="min-w-0 rounded-lg border border-border/80 bg-muted/20 px-2.5 py-2"
        >
          <p className="text-3xs text-muted-foreground">
            {t('pelago.finops.basis.estimatedTitle', 'Estimated API')}
          </p>
          <p className="mt-0.5 text-xs font-semibold text-foreground tabular-nums">
            ~{formatFinopsUsd(data.estimatedCostUsd)}
          </p>
          <p className="text-3xs text-muted-foreground tabular-nums">
            {t('pelago.finops.basis.callsSub', '{{count}} calls', { count: estimatedCalls })}
          </p>
        </div>

        <div
          data-pelago-finops-basis="unmetered"
          className="min-w-0 rounded-lg border border-border/80 bg-muted/20 px-2.5 py-2"
        >
          <p className="text-3xs text-muted-foreground">
            {t('pelago.finops.basis.unmeteredTitle', 'Native Account')}
          </p>
          <p className="mt-0.5 text-xs font-semibold text-foreground tabular-nums">
            {t('pelago.finops.basis.unmeteredCallsValue', '{{count}} calls', {
              count: unmeteredCalls
            })}
          </p>
          <p className="text-3xs text-muted-foreground">
            {t('pelago.finops.basis.unmeteredNoteShort', 'Subscription · count only')}
          </p>
        </div>

        <div
          data-pelago-finops-basis="free"
          className="min-w-0 rounded-lg border border-border/80 bg-muted/20 px-2.5 py-2"
        >
          <p className="text-3xs text-muted-foreground">
            {t('pelago.finops.basis.localFreeTitle', 'Local / Free')}
          </p>
          <p className="mt-0.5 text-xs font-semibold text-foreground tabular-nums">$0.00</p>
          <p className="text-3xs text-muted-foreground tabular-nums">
            {t('pelago.finops.basis.callsSub', '{{count}} calls', { count: localFreeCalls })}
          </p>
        </div>
      </div>

      {unmeteredCalls > 0 ? (
        <div className="flex items-start gap-2 rounded-md border border-border/70 bg-muted/25 px-2.5 py-1.5 text-3xs text-muted-foreground">
          <Info className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.finops.basis.unmeteredDisclaimer',
              'External CLIs signed in with a native subscription account run outside Model Routing Center and cannot be billed precisely in USD — tracked separately as unmetered calls.'
            )}
          </span>
        </div>
      ) : null}

      {byTaskKind.length > 0 ? (
        <div
          data-pelago-finops-task-kinds=""
          className="space-y-2 rounded-lg border border-border/80 bg-background/70 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="inline-flex items-center gap-1.5 text-2xs font-semibold text-foreground">
              <Layers className="size-3.5 text-primary" aria-hidden />
              <span>{t('pelago.finops.taskKindTitle', 'Auto-Routing by Task Scenario')}</span>
            </h4>
            <Badge variant="secondary">{byTaskKind.length}</Badge>
          </div>
          <div className="grid grid-cols-1 gap-1.5 @lg:grid-cols-2">
            {byTaskKind.map((row) => (
              <div
                key={row.taskKind}
                data-pelago-task-kind-row={row.taskKind}
                className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 rounded-md border border-border/60 bg-muted/20 px-2.5 py-1.5 text-3xs"
              >
                <span className="font-medium text-foreground">
                  {formatFinopsTaskKindLabel(row.taskKind, t)}
                </span>
                <div className="flex flex-wrap items-center gap-1 tabular-nums">
                  {row.tierCalls.economy ? (
                    <Badge variant="secondary">
                      <span className="text-3xs">
                        {tierName('economy')} {row.tierCalls.economy}
                      </span>
                    </Badge>
                  ) : null}
                  {row.tierCalls.balanced ? (
                    <Badge variant="outline">
                      <span className="text-3xs">
                        {tierName('balanced')} {row.tierCalls.balanced}
                      </span>
                    </Badge>
                  ) : null}
                  {row.tierCalls.frontier ? (
                    <Badge variant="outline">
                      <span className="text-3xs">
                        {tierName('frontier')} {row.tierCalls.frontier}
                      </span>
                    </Badge>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {recentRoutes.length > 0 ? (
        <div
          data-pelago-finops-recent-routes=""
          className="space-y-2 rounded-lg border border-border/80 bg-background/70 p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="inline-flex items-center gap-1.5 text-2xs font-semibold text-foreground">
              <Route className="size-3.5 text-primary" aria-hidden />
              <span>{t('pelago.finops.recentRoutesTitle', 'Models used recently')}</span>
            </h4>
            <Badge variant="outline">
              {recentRoutes.length > 15 ? `15 / ${recentRoutes.length}` : recentRoutes.length}
            </Badge>
          </div>
          <div className="scrollbar-sleek max-h-48 space-y-1 overflow-y-auto pr-1">
            {recentRoutes.slice(0, 15).map((entry) => {
              const actorLabel =
                entry.usageScope === 'system'
                  ? t('pelago.finops.scope.system', 'System')
                  : entry.usageScope === 'engineering' ||
                      entry.botId === '__engineering__' ||
                      entry.botId === '__direct__'
                    ? t('pelago.finops.scope.engineering', 'Engineering Mode')
                    : (botNameById?.get(entry.botId) ?? entry.botId)
              const costLabel =
                entry.costBasis === 'measured'
                  ? `${formatFinopsUsd(entry.costUsd)} ${t('pelago.finops.basis.measuredShort', 'Measured')}`
                  : entry.costBasis === 'estimated'
                    ? `~${formatFinopsUsd(entry.costUsd)} ${t('pelago.finops.basis.estimatedShort', 'Est.')}`
                    : entry.costBasis === 'unmetered'
                      ? t('pelago.finops.basis.unmeteredBadge', 'Subscription · unbilled')
                      : t('pelago.finops.basis.localFree', 'Local / Free')
              return (
                <div
                  key={entry.id}
                  data-pelago-route-trace-item={entry.taskKind ?? entry.routingSource}
                  title={[entry.model ?? entry.agent, entry.routingReason].filter(Boolean).join(' · ')}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/50 bg-muted/15 px-2.5 py-1.5 text-3xs"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Badge variant={entry.tier === 'economy' ? 'secondary' : 'outline'}>
                      <span className="text-3xs">
                        {entry.escalatedFromTier
                          ? `${tierName(entry.escalatedFromTier)} → ${tierName(entry.tier)}`
                          : tierName(entry.tier)}
                      </span>
                    </Badge>
                    {entry.escalatedFromTier ? (
                      <ArrowUpRight className="size-3 text-primary" aria-hidden />
                    ) : null}
                    <span className="font-medium text-foreground">
                      {entry.taskKind
                        ? formatFinopsTaskKindLabel(entry.taskKind, t)
                        : formatFinopsRoutingSourceLabel(entry.routingSource, t)}
                    </span>
                    <span className="max-w-40 truncate text-muted-foreground">
                      {entry.model ?? entry.agent}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 text-muted-foreground tabular-nums">
                    <span className="max-w-28 truncate">{actorLabel}</span>
                    <span className="font-medium text-foreground">{costLabel}</span>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}
