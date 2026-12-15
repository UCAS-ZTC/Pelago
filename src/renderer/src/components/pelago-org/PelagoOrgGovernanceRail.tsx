// Wide-viewport right governance & FinOps rail (Overview | Approvals | FinOps) for PelagoOrgPanel.
import { useId, useMemo, useRef, useState } from 'react'
import { BarChart3, ChevronRight, Coins, History, ListChecks, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { PelagoDelegationsCard } from './PelagoDelegationsCard'
import { PelagoDepartmentEfficiencyCard } from './PelagoDepartmentEfficiencyCard'
import { PelagoModelFinopsCard } from './PelagoModelFinopsCard'
import { PelagoProposalsAndAuditCard } from './PelagoProposalsAndAuditCard'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'
import { ACTIVE_DELEGATION_STATUSES } from './pelago-org-pyramid-metrics'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL,
  formatFinopsUsd
} from './use-pelago-finops-preview'

type RailTab = 'overview' | 'approvals' | 'finops'
const TAB_ORDER: readonly RailTab[] = ['overview', 'approvals', 'finops']

export function PelagoOrgGovernanceRail({
  hostId,
  target,
  hostOffline,
  isCompanyDesk,
  fillHeight = false,
  policyBadgeText,
  timeoutText,
  refreshSeq,
  finops,
  bots,
  botNameById,
  departments,
  pendingProposals,
  recentAudits,
  delegations,
  activeDelegations,
  onRefresh,
  onFinopsMutated
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  hostOffline: boolean
  isCompanyDesk: boolean
  fillHeight?: boolean
  policyBadgeText?: string
  timeoutText?: string
  refreshSeq: number
  finops: PelagoModelFinopsSummary | null
  bots: readonly Bot[]
  botNameById: ReadonlyMap<string, string>
  departments: readonly PelagoDepartmentRecord[]
  pendingProposals: PelagoOrgStateSnapshot['pendingProposals']
  recentAudits: PelagoOrgStateSnapshot['recentAudits']
  delegations: readonly PelagoDelegationRecord[]
  activeDelegations: number
  onRefresh: () => Promise<void>
  onFinopsMutated: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const baseId = useId()
  const [activeTab, setActiveTab] = useState<RailTab>('overview')
  const [visited, setVisited] = useState<{ approvals: boolean; finops: boolean }>({
    approvals: false,
    finops: false
  })
  const tabRefs = useRef<Partial<Record<RailTab, HTMLButtonElement | null>>>({})
  const panelRef = useRef<HTMLDivElement>(null)

  const selectTab = (next: RailTab, focusTab = false) => {
    setActiveTab(next)
    if (next === 'approvals' && !visited.approvals) {
      setVisited((prev) => ({ ...prev, approvals: true }))
    } else if (next === 'finops' && !visited.finops) {
      setVisited((prev) => ({ ...prev, finops: true }))
    }
    if (panelRef.current) {
      panelRef.current.scrollTop = 0
    }
    if (focusTab) {
      requestAnimationFrame(() => tabRefs.current[next]?.focus())
    }
  }

  const nonCanceledCount = useMemo(
    () => delegations.filter((d) => d.status !== 'canceled').length,
    [delegations]
  )
  const hasEfficiency = departments.length > 0 || nonCanceledCount > 0
  const activeAssigneeNames = useMemo(() => {
    const names: string[] = []
    const seen = new Set<string>()
    for (const item of delegations) {
      if (!ACTIVE_DELEGATION_STATUSES.has(item.status) || seen.has(item.assigneeBotId)) {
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
  const totalSpend = finops ? finops.measuredCostUsd + finops.estimatedCostUsd : 0
  const hasMeasuredSpend = Boolean(finops && finops.measuredCostUsd > 0)
  const hasEstimatedSpend = Boolean(finops && finops.estimatedCostUsd > 0)
  const spendBasisTag =
    finops && totalSpend === 0
      ? finops.totalQuotaUnits > 0
        ? t('pelago.finops.basis.quotaOnly', 'Quota units')
        : t('pelago.finops.basis.localFree', 'Local / Free')
      : hasMeasuredSpend && hasEstimatedSpend
        ? t('pelago.finops.basis.mixed', 'Measured + Estimated')
        : hasEstimatedSpend
          ? t('ztc.finops.basis.estimated', 'Estimated')
          : hasMeasuredSpend
            ? t('pelago.finops.basis.measured', 'Measured API')
            : null
  const mixedSpendSplit =
    finops && hasMeasuredSpend && hasEstimatedSpend
      ? `${t('pelago.finops.basis.measuredShort', 'Measured')} ${formatFinopsUsd(finops.measuredCostUsd)} · ${t('pelago.finops.basis.estimatedShort', 'Est.')} ${formatFinopsUsd(finops.estimatedCostUsd)}`
      : null
  const savingsPct =
    finops && Number.isFinite(finops.estimatedSavingsPercent) && finops.estimatedSavingsPercent > 0
      ? Math.round(finops.estimatedSavingsPercent)
      : 0

  const tabs: readonly { id: RailTab; label: string; count?: number }[] = [
    { id: 'overview', label: t('pelago.org.rail.overview', 'Overview') },
    {
      id: 'approvals',
      label: t('pelago.org.rail.approvals', 'Approvals'),
      count: pendingProposals.length > 0 ? pendingProposals.length : undefined
    },
    { id: 'finops', label: t('pelago.org.rail.finops', 'FinOps') }
  ]

  const onTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, current: RailTab) => {
    const idx = TAB_ORDER.indexOf(current)
    let next: RailTab | null = null
    if (event.key === 'ArrowRight') {
      next = TAB_ORDER[(idx + 1) % TAB_ORDER.length] ?? null
    } else if (event.key === 'ArrowLeft') {
      next = TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length] ?? null
    } else if (event.key === 'Home') {
      next = TAB_ORDER[0] ?? null
    } else if (event.key === 'End') {
      next = TAB_ORDER.at(-1) ?? null
    }
    if (next) {
      event.preventDefault()
      selectTab(next, true)
    }
  }

  return (
    <aside
      data-pelago-org-governance-rail=""
      aria-label={t('pelago.org.rail.aria', 'Organization governance and FinOps panel')}
      className={cn(
        'flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs',
        fillHeight
          ? 'h-full min-h-0'
          : cn(
              'sticky top-0',
              isCompanyDesk ? 'max-h-[calc(100dvh-8.5rem)]' : 'max-h-[calc(100dvh-11.5rem)]'
            )
      )}
    >
      <div
        role="tablist"
        aria-label={t('pelago.org.rail.tabsAria', 'Governance rail sections')}
        className="grid shrink-0 grid-cols-3 border-b border-border bg-muted/25 px-1.5 pt-1.5"
      >
        {tabs.map((tab) => {
          const selected = activeTab === tab.id
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el
              }}
              id={`${baseId}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={selected ? `${baseId}-panel-${tab.id}` : undefined}
              tabIndex={selected ? 0 : -1}
              onKeyDown={(e) => onTabKeyDown(e, tab.id)}
              onClick={() => selectTab(tab.id)}
              className={cn(
                'relative inline-flex min-w-0 items-center justify-center gap-1 rounded-t-md px-1.5 py-2 text-2xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                selected
                  ? 'text-foreground after:absolute after:right-2 after:bottom-0 after:left-2 after:h-0.5 after:rounded-full after:bg-primary'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <span className="truncate">{tab.label}</span>
              {tab.count !== undefined ? (
                <span className="shrink-0 rounded-full bg-primary/15 px-1.5 text-3xs font-semibold text-foreground tabular-nums">
                  {tab.count > 99 ? '99+' : tab.count}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>

      <div
        ref={panelRef}
        id={`${baseId}-panel-${activeTab}`}
        role="tabpanel"
        tabIndex={0}
        aria-labelledby={`${baseId}-tab-${activeTab}`}
        className="scrollbar-sleek @container min-h-0 flex-1 overflow-y-auto p-2.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset [&_[data-slot=card]]:border-border [&_[data-slot=card]]:bg-background/70 [&_[data-slot=card-content]]:px-3 [&_[data-slot=card-header]]:px-3"
      >
        <div className={activeTab === 'overview' ? 'flex min-h-full flex-col gap-2.5' : 'hidden'}>
          <button
            type="button"
            onClick={() => selectTab('approvals', true)}
            className="flex flex-col gap-2 rounded-xl border border-border bg-background/70 p-3 text-left transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
                <History className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span className="truncate">
                  {t('ztc.org.strip.auditSummary', 'Approvals & Audit Rollback')}
                </span>
              </span>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </span>
            <span className="flex items-center justify-between gap-2 rounded-lg border border-border/80 bg-card px-2.5 py-1.5 text-2xs text-muted-foreground tabular-nums">
              <span className="truncate">
                {t('ztc.org.dock.pendingSubtitle', '{{pending}} pending · {{logs}} audit logs', {
                  pending: pendingProposals.length,
                  logs: recentAudits.length
                })}
              </span>
              <Badge variant={pendingProposals.length > 0 ? 'default' : 'secondary'}>
                {pendingProposals.length}
              </Badge>
            </span>
          </button>

          <button
            type="button"
            onClick={() => selectTab('approvals', true)}
            className="flex flex-col gap-2 rounded-xl border border-border bg-background/70 p-3 text-left transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
                <ListChecks className="size-3.5 shrink-0 text-ztc-chart-2" aria-hidden />
                <span className="truncate">
                  {t('ztc.org.strip.delegationsSummary', 'Active & Recent Delegations')}
                </span>
              </span>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </span>
            <span className="flex items-center justify-between gap-2 text-2xs text-muted-foreground tabular-nums">
              <span className="truncate">
                {t('ztc.org.dock.delegationsSubtitle', '{{active}} active · {{total}} total', {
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
                    className="max-w-[7.5rem] truncate rounded-full border border-border/80 bg-card px-2 py-0.5 text-3xs font-medium text-foreground"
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
            onClick={() => selectTab('finops', true)}
            className="flex flex-col gap-2 rounded-xl border border-border bg-background/70 p-3 text-left transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
                <Coins className="size-3.5 shrink-0 text-ztc-chart-3" aria-hidden />
                <span className="truncate">
                  {t('pelago.org.rail.finopsShortTitle', '7-day Model FinOps')}
                </span>
              </span>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </span>
            {finops && finops.totalCalls > 0 ? (
              <>
                <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-sm font-semibold text-foreground tabular-nums">
                  <span>{formatFinopsUsd(totalSpend)}</span>
                  {spendBasisTag ? (
                    <span className="text-3xs font-normal text-muted-foreground">
                      {spendBasisTag}
                    </span>
                  ) : null}
                  <span className="text-2xs font-normal text-muted-foreground">
                    {t('pelago.org.rail.callsShort', '· {{calls}} calls', {
                      calls: finops.totalCalls
                    })}
                  </span>
                </span>
                {mixedSpendSplit ? (
                  <span className="text-3xs text-muted-foreground tabular-nums">
                    {mixedSpendSplit}
                  </span>
                ) : null}
                <span
                  className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
                  aria-hidden
                >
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
                <span className="flex items-center justify-between gap-2 text-3xs">
                  {savingsPct > 0 ? (
                    <span className="font-medium text-primary tabular-nums">
                      {t('ztc.home.bento.savedBadge', '~{{pct}}% saved', { pct: savingsPct })}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">
                      {t('ztc.home.bento.window7d', '7d')}
                    </span>
                  )}
                  <span className="text-muted-foreground">
                    {t('pelago.org.rail.manageLedger', 'Open ledger →')}
                  </span>
                </span>
              </>
            ) : (
              <span className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                <span>{t('ztc.finops.stripHint', 'Tier mix · savings · budgets')}</span>
                <Badge variant="secondary">{t('ztc.home.bento.window7d', '7d')}</Badge>
              </span>
            )}
          </button>

          {policyBadgeText ? (
            <div className="mt-auto flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/25 px-3 py-2 text-3xs text-muted-foreground tabular-nums">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground/85">
                <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span className="truncate">{policyBadgeText}</span>
              </span>
              {timeoutText ? <span className="shrink-0">{timeoutText}</span> : null}
            </div>
          ) : null}
        </div>

        {visited.approvals ? (
          <div className={activeTab === 'approvals' ? 'flex flex-col gap-3' : 'hidden'}>
            <PelagoProposalsAndAuditCard
              target={target}
              proposals={pendingProposals}
              audits={recentAudits}
              onChanged={onRefresh}
            />
            <PelagoDelegationsCard
              target={target}
              delegations={delegations}
              botNameById={botNameById}
              onChanged={onRefresh}
            />
            {hasEfficiency ? (
              <PelagoDepartmentEfficiencyCard
                hostId={hostId}
                departments={departments}
                bots={bots}
                delegations={delegations}
                onOpenOrgChart={undefined}
              />
            ) : null}
          </div>
        ) : null}

        {visited.finops ? (
          <div className={activeTab === 'finops' ? 'block' : 'hidden'}>
            <PelagoModelFinopsCard
              key={hostId}
              target={target}
              botNameById={botNameById}
              bots={bots}
              offline={hostOffline}
              refreshSeq={refreshSeq}
              onMutated={onFinopsMutated}
            />
          </div>
        ) : null}
      </div>
    </aside>
  )
}
