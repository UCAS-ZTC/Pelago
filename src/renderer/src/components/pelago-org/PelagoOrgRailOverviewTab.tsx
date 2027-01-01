// Overview summary tab body for PelagoOrgGovernanceRail (Approvals, Delegations, and cost quick cards).
import { useMemo } from 'react'
import { BarChart3, ChevronRight, Coins, History, ListChecks } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationInProgress } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import { finopsPeriodOf } from '../../../../shared/ztc-bots/pelago-finops-period'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { finopsPeriodLabel } from './pelago-finops-period-label'
import type { PelagoOrgRailTab } from './pelago-org-rail-navigation'
import {
  formatHonestFinopsSavings,
  formatTransparentFinopsHeadline
} from './pelago-finops-display'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL
} from './use-pelago-finops-preview'

export function PelagoOrgRailOverviewTab({
  visible,
  pendingProposalCount,
  recentAuditCount,
  delegations,
  activeDelegations,
  nonCanceledCount,
  hasEfficiency,
  botNameById,
  finops,
  onSelectTab
}: {
  visible: boolean
  pendingProposalCount: number
  recentAuditCount: number
  delegations: readonly PelagoDelegationRecord[]
  activeDelegations: number
  nonCanceledCount: number
  hasEfficiency: boolean
  botNameById: ReadonlyMap<string, string>
  finops: PelagoModelFinopsSummary | null
  onSelectTab: (tab: PelagoOrgRailTab, focusTab?: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeAssigneeNames = useMemo(() => {
    const names: string[] = []
    const seen = new Set<string>()
    for (const item of delegations) {
      if (!isDelegationInProgress(item) || seen.has(item.assigneeBotId)) {
        continue
      }
      seen.add(item.assigneeBotId)
      names.push(botNameById.get(item.assigneeBotId) ?? item.assigneeBotId)
      if (names.length >= 3) {
        break
      }
    }
    return names
  }, [botNameById, delegations])

  const tierShares = useMemo(() => (finops ? computeFinopsTierShares(finops) : []), [finops])
  const barSegments = useMemo(() => computeNormalizedBarWidths(tierShares), [tierShares])
  const headline = useMemo(
    () => (finops ? formatTransparentFinopsHeadline(finops, t) : null),
    [finops, t]
  )
  const savings = useMemo(
    () => (finops ? formatHonestFinopsSavings(finops, t) : null),
    [finops, t]
  )

  const periodLabel = finopsPeriodLabel(finopsPeriodOf(finops), t)

  const overviewCardClass =
    'pelago-surface-card group flex cursor-pointer flex-col gap-2.5 rounded-xl border border-border bg-card p-3.5 text-left shadow-xs transition-colors hover:border-primary/35 hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none'

  return (
    <div className={visible ? 'flex min-h-full flex-col gap-2.5' : 'hidden'}>
      <button
        type="button"
        onClick={() => onSelectTab('approvals', true)}
        className={overviewCardClass}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
            <span
              className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"
              aria-hidden
            >
              <History className="size-3.5" />
            </span>
            <span className="truncate">
              {t('ztc.org.strip.auditSummary', 'Approvals and changes')}
            </span>
          </span>
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
            aria-hidden
          />
        </span>
        <span className="flex items-center justify-between gap-2 text-2xs text-muted-foreground tabular-nums">
          <span className="truncate">
            {t('ztc.org.dock.pendingSubtitle', '{{pending}} to approve · {{logs}} changes', {
              pending: pendingProposalCount,
              logs: recentAuditCount,
              count: recentAuditCount,
              defaultValue_one: '{{pending}} to approve · {{logs}} change'
            })}
          </span>
          <Badge variant={pendingProposalCount > 0 ? 'default' : 'secondary'}>
            {pendingProposalCount}
          </Badge>
        </span>
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('approvals', true)}
        className={overviewCardClass}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
            <span
              className="flex size-6 shrink-0 items-center justify-center rounded-md bg-ztc-chart-2/12 text-ztc-chart-2"
              aria-hidden
            >
              <ListChecks className="size-3.5" />
            </span>
            <span className="truncate">
              {t('ztc.org.strip.delegationsSummary', 'Recent tasks')}
            </span>
          </span>
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
            aria-hidden
          />
        </span>
        <span className="flex items-center justify-between gap-2 text-2xs text-muted-foreground tabular-nums">
          <span className="truncate">
            {t('ztc.org.dock.delegationsSubtitle', '{{active}} in progress · {{total}} recent', {
              active: activeDelegations,
              total: delegations.length
            })}
          </span>
          <Badge variant={activeDelegations > 0 ? 'default' : 'secondary'}>
            {activeDelegations}
          </Badge>
        </span>
        {activeAssigneeNames.length > 0 ? (
          <span className="flex flex-wrap gap-1 pt-0.5">
            {activeAssigneeNames.map((name) => (
              <span
                key={name}
                className="max-w-[7.5rem] truncate rounded-full border border-border/75 bg-muted/55 px-2 py-0.5 text-3xs font-medium text-foreground"
              >
                @{name}
              </span>
            ))}
          </span>
        ) : null}
        {hasEfficiency ? (
          <span className="inline-flex items-center gap-1 pt-0.5 text-3xs text-muted-foreground tabular-nums">
            <BarChart3 className="size-3 shrink-0" aria-hidden />
            <span>
              {t('ztc.org.dock.efficiencyBtn', 'Efficiency ({{count}})', {
                count: nonCanceledCount
              })}
            </span>
          </span>
        ) : null}
      </button>

      <button
        type="button"
        onClick={() => onSelectTab('finops', true)}
        className={overviewCardClass}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
            <span
              className="flex size-6 shrink-0 items-center justify-center rounded-md bg-ztc-chart-3/12 text-ztc-chart-3"
              aria-hidden
            >
              <Coins className="size-3.5" />
            </span>
            <span className="truncate">
              {t('pelago.org.rail.finops', 'Cost')} · {periodLabel}
            </span>
          </span>
          <ChevronRight
            className="size-3.5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
            aria-hidden
          />
        </span>
        {finops && finops.totalCalls > 0 ? (
          <>
            <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-sm font-semibold text-foreground tabular-nums">
              <span>{headline?.primaryValue ?? '$0.00'}</span>
              {headline ? (
                <span className="text-3xs font-normal text-muted-foreground">
                  {headline.primaryBasisLabel}
                </span>
              ) : null}
              <span className="text-2xs font-normal text-muted-foreground">
                {t('pelago.org.rail.callsShort', '· {{calls}} calls', {
                  calls: finops.totalCalls
                })}
              </span>
            </span>
            {headline && headline.secondaryBadges.length > 0 ? (
              <span className="flex flex-wrap gap-1 text-3xs text-muted-foreground tabular-nums">
                {headline.secondaryBadges.map((badge) => (
                  <span
                    key={`${badge.kind}:${badge.text}`}
                    className="rounded border border-border/70 bg-muted/40 px-1.5 py-0.5"
                  >
                    {badge.text}
                  </span>
                ))}
              </span>
            ) : null}
            <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
              {barSegments.map(({ share, widthPct }) => (
                <span
                  key={share.tier}
                  className="block h-full"
                  style={{
                    width: `${widthPct}%`,
                    backgroundColor: FINOPS_TIER_FILL[share.tier]
                  }}
                />
              ))}
            </span>
            <span className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 text-3xs">
              {savings?.compactBadge ? (
                <span
                  className={
                    savings.kind === 'saved'
                      ? 'min-w-0 truncate font-medium text-primary tabular-nums'
                      : 'min-w-0 truncate text-muted-foreground'
                  }
                  title={savings.tooltip ?? undefined}
                >
                  {savings.compactBadge}
                </span>
              ) : (
                <span className="text-muted-foreground">{periodLabel}</span>
              )}
              <span className="shrink-0 text-muted-foreground">
                {t('pelago.org.rail.manageLedger', 'Open ledger →')}
              </span>
            </span>
          </>
        ) : (
          <span className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
            <span>{t('ztc.finops.stripHint', 'Use · savings · budget')}</span>
            <Badge variant="secondary">{periodLabel}</Badge>
          </span>
        )}
      </button>
    </div>
  )
}
