// Models by level and the costs of this week for PelagoSharedBrainSideRail.
import { ArrowRight, Coins, SlidersHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  formatHonestFinopsSavings,
  formatTransparentFinopsHeadline
} from '@/components/pelago-org/pelago-finops-display'
import { finopsPeriodLabel } from '@/components/pelago-org/pelago-finops-period-label'
import {
  FINOPS_TIER_FILL,
  type FinopsPreviewError,
  type FinopsTierShare
} from '@/components/pelago-org/use-pelago-finops-preview'
import { useTranslate } from '@/i18n/use-translate'
import { finopsPeriodOf } from '../../../../../../shared/ztc-bots/pelago-finops-period'
import type { PelagoModelFinopsSummary } from '../../../../../../shared/ztc-bots/pelago-model-finops-types'
import type { PelagoRoutableTier } from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'

export type PelagoSharedBrainTierRow = {
  tier: PelagoRoutableTier
  label: string
  summary: string
}

export function PelagoSharedBrainLedgerCard({
  embedded = false,
  tiers,
  offline,
  loading,
  error,
  finops,
  tierShares,
  barSegments,
  onOpenModels
}: {
  embedded?: boolean
  tiers?: readonly PelagoSharedBrainTierRow[]
  offline: boolean
  loading: boolean
  error: FinopsPreviewError
  finops: PelagoModelFinopsSummary | null
  tierShares: readonly FinopsTierShare[]
  barSegments: readonly { share: FinopsTierShare; widthPct: number }[]
  onOpenModels: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const hasTiers = Boolean(tiers && tiers.length > 0)
  const headline = finops ? formatTransparentFinopsHeadline(finops, t) : null
  const savings = finops ? formatHonestFinopsSavings(finops, t) : null
  const savingsLabel = savings?.compactBadge ?? null
  const periodLabel = finopsPeriodLabel(finopsPeriodOf(finops), t)

  return (
    <section
      className={
        embedded
          ? 'space-y-3 p-4'
          : 'space-y-3 rounded-xl border border-border bg-card p-4 pelago-surface-card'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
          {hasTiers ? (
            <SlidersHorizontal className="size-3.5 shrink-0 text-primary" aria-hidden />
          ) : (
            <Coins className="size-3.5 shrink-0 text-ztc-chart-3" aria-hidden />
          )}
          <span className="truncate">
            {hasTiers
              ? t('pelago.shared.rail.tiersTitle', 'Models by level')
              : t('pelago.org.rail.finops', 'Cost')}
          </span>
        </h2>
        <Badge variant="secondary">{periodLabel}</Badge>
      </div>

      {hasTiers && tiers ? (
        <dl className="space-y-1.5">
          {tiers.map(({ tier, label, summary }) => (
            <div key={tier} className="flex items-center justify-between gap-2 text-2xs">
              <dt className="flex shrink-0 items-center gap-1.5 font-medium text-foreground">
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{
                    backgroundColor:
                      tier === 'frontier' ? 'var(--status-warning-text)' : FINOPS_TIER_FILL[tier]
                  }}
                />
                <span>{label}</span>
              </dt>
              <dd
                className="min-w-0 truncate text-right font-mono text-3xs text-muted-foreground tabular-nums"
                title={summary}
              >
                {summary}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="space-y-2 rounded-lg border border-border/65 bg-muted/20 p-2.5 pelago-inset-well">
        {hasTiers ? (
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-3xs font-medium text-muted-foreground">
            <span className="flex min-w-0 items-center gap-1">
              <Coins className="size-3 shrink-0 text-ztc-chart-3" aria-hidden />
              <span className="truncate">
                {t('pelago.org.rail.finops', 'Cost')} · {periodLabel}
              </span>
            </span>
            {savingsLabel ? (
              <span
                className={
                  savings?.kind === 'single_model'
                    ? 'shrink-0 font-normal text-muted-foreground'
                    : 'shrink-0 font-medium text-primary tabular-nums'
                }
                title={savings?.tooltip ?? undefined}
                data-pelago-finops-savings-badge={savings?.kind ?? 'saved'}
              >
                {savingsLabel}
              </span>
            ) : null}
          </div>
        ) : null}
        {offline ? (
          <p className="text-2xs text-muted-foreground">
            {t('pelago.shared.rail.offline', 'Offline')}
          </p>
        ) : loading && !finops ? (
          <p className="text-2xs text-muted-foreground">
            {t('ztc.finops.loading', 'Loading model usage metrics…')}
          </p>
        ) : error && !finops ? (
          <p className="text-2xs text-muted-foreground">
            {t('pelago.shared.rail.unavailable', 'Unavailable')}
          </p>
        ) : finops && finops.totalCalls > 0 ? (
          <div className="space-y-2">
            <div className="space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-sm font-semibold text-foreground tabular-nums">
                <span>{headline?.primaryValue ?? '$0.00'}</span>
                {headline ? (
                  <span className="text-3xs font-normal text-muted-foreground">
                    {headline.primaryBasisLabel}
                  </span>
                ) : null}
                <span className="text-2xs font-normal text-muted-foreground">
                  {t('pelago.org.rail.callsShort', '· {{calls}} calls', { calls: finops.totalCalls })}
                </span>
              </div>
              {headline && headline.secondaryBadges.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {headline.secondaryBadges.map((badge) => (
                    <Badge key={`${badge.kind}:${badge.text}`} variant="outline">
                      <span className="text-3xs tabular-nums">{badge.text}</span>
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
              {barSegments.map(({ share, widthPct }) => (
                <span
                  key={share.tier}
                  className="block h-full"
                  style={{
                    width: `${widthPct}%`,
                    backgroundColor:
                      share.tier === 'frontier'
                        ? 'var(--status-warning-text)'
                        : FINOPS_TIER_FILL[share.tier]
                  }}
                />
              ))}
            </div>
            {tierShares.some((s) => s.calls > 0) ? (
              <div className="grid grid-cols-3 gap-1 pt-0.5 text-3xs text-muted-foreground tabular-nums">
                {tierShares.map((share) => (
                  <div key={share.tier} className="min-w-0 truncate">
                    <span
                      aria-hidden
                      className="mr-1 inline-block size-1.5 rounded-full align-middle"
                      style={{
                        backgroundColor:
                          share.tier === 'frontier'
                            ? 'var(--status-warning-text)'
                            : FINOPS_TIER_FILL[share.tier]
                      }}
                    />
                    <span className="font-medium text-foreground">{share.label}</span>{' '}
                    <span>{share.calls}</span>
                  </div>
                ))}
              </div>
            ) : null}
            {!hasTiers && savingsLabel ? (
              <div
                className={
                  savings?.kind === 'single_model'
                    ? 'text-3xs text-muted-foreground'
                    : 'text-3xs font-medium text-primary tabular-nums'
                }
                title={savings?.tooltip ?? undefined}
                data-pelago-finops-savings-badge={savings?.kind ?? 'saved'}
              >
                {savingsLabel}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {t('pelago.shared.rail.ledgerEmpty', 'No model was used in this period.')}
          </p>
        )}
      </div>

      <Button type="button" size="xs" variant="outline" className="w-full" onClick={onOpenModels}>
        <span>{t('pelago.shared.rail.manageRoutingBtn', 'Assign models')}</span>
        <ArrowRight className="size-3" aria-hidden />
      </Button>
    </section>
  )
}
