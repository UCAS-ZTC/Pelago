// Companion Bento cards on Pelago Home: Org Pulse mini hierarchy & 7-day Model Mix / FinOps bar.
import { useMemo } from 'react'
import { ArrowRight, Building2, Coins, Crown } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import { buildDepartmentTreeNodes } from '../../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoRoutableTier } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { departmentAccentBarClass, usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import { ACTIVE_DELEGATION_STATUSES } from '../pelago-org/pelago-org-pyramid-metrics'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL,
  formatFinopsUsd,
  usePelagoFinopsPreview
} from '../pelago-org/use-pelago-finops-preview'

const MAX_VISIBLE_DEPTS = 4

export function PelagoHomeBentoSideStack({
  hostId,
  target,
  offline,
  bots,
  chiefBot,
  orgState,
  refreshSeq,
  layout,
  onOpenOrg,
  onOpenModelRegistry
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  offline: boolean
  bots: readonly Bot[]
  chiefBot: Bot | null
  orgState: PelagoOrgStateSnapshot | null
  refreshSeq: number
  layout: 'stack' | 'row'
  onOpenOrg: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(orgState?.orgTerminology, hostId)
  const departments = useMemo(() => orgState?.departments ?? [], [orgState?.departments])
  const deptTree = useMemo(() => buildDepartmentTreeNodes(departments, bots), [departments, bots])
  const activeDelegations = useMemo(
    () =>
      (orgState?.delegations ?? []).filter((d) => ACTIVE_DELEGATION_STATUSES.has(d.status)).length,
    [orgState?.delegations]
  )
  const { data: finops, error: finopsError } = usePelagoFinopsPreview({
    hostId,
    target,
    offline,
    refreshSeq,
    windowDays: 7
  })

  const visibleRoots = deptTree.roots.slice(0, MAX_VISIBLE_DEPTS)
  const overflowCount = Math.max(0, deptTree.roots.length - MAX_VISIBLE_DEPTS)
  const tierShares = useMemo(() => (finops ? computeFinopsTierShares(finops) : []), [finops])
  const barSegments = useMemo(() => computeNormalizedBarWidths(tierShares), [tierShares])
  const hasRealFinops = Boolean(finops && finops.totalCalls > 0)
  const showFinopsCard = offline || Boolean(finopsError) || hasRealFinops
  const totalSpend = finops ? finops.measuredCostUsd + finops.estimatedCostUsd : 0
  const hasMeasured = Boolean(finops && finops.measuredCostUsd > 0)
  const hasEstimated = Boolean(finops && finops.estimatedCostUsd > 0)
  const quotaOnly = Boolean(finops && totalSpend === 0 && finops.totalQuotaUnits > 0)
  const localFreeOnly = Boolean(finops && finops.totalCalls > 0 && totalSpend === 0 && !quotaOnly)
  const spendBasisLabel = localFreeOnly
    ? t('pelago.finops.basis.localFree', 'Local / Free')
    : quotaOnly
      ? t('pelago.finops.basis.quotaOnly', 'Quota units')
      : hasMeasured && hasEstimated
        ? t('pelago.finops.basis.mixed', 'Measured + Estimated')
        : hasEstimated
          ? t('ztc.finops.basis.estimated', 'Estimated')
          : hasMeasured
            ? t('pelago.finops.basis.measured', 'Measured API')
            : t('ztc.home.bento.spendLabel', '7d spend')
  const mixedSpendDetail =
    finops && hasMeasured && hasEstimated
      ? `${t('pelago.finops.basis.measuredShort', 'Measured')} ${formatFinopsUsd(finops.measuredCostUsd)} · ${t('pelago.finops.basis.estimatedShort', 'Est.')} ${formatFinopsUsd(finops.estimatedCostUsd)}`
      : null
  const savingsPct =
    finops && Number.isFinite(finops.estimatedSavingsPercent) && finops.estimatedSavingsPercent > 0
      ? Math.round(finops.estimatedSavingsPercent)
      : 0

  const tierLabel = (tier: PelagoRoutableTier): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')

  const mixAriaLabel =
    tierShares.length > 0
      ? `${t('ztc.home.bento.finopsTitle', 'Model Mix & FinOps')}: ${tierShares
          .map((s) => `${tierLabel(s.tier)} ${s.label}`)
          .join(', ')}`
      : t('ztc.home.bento.finopsTitle', 'Model Mix & FinOps')

  return (
    <div
      data-pelago-home-bento-side=""
      className={cn(
        layout === 'stack' || !showFinopsCard
          ? 'flex flex-col gap-3.5'
          : 'grid grid-cols-1 gap-3.5 @[48rem]/rail-page:grid-cols-2'
      )}
    >
      <section
        aria-label={t('ztc.home.bento.orgPulseTitle', 'Org Pulse')}
        className="@container flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Building2 className="size-3.5 text-primary" aria-hidden />
            <span>{t('ztc.home.bento.orgPulseTitle', 'Org Pulse')}</span>
          </div>
          {activeDelegations > 0 ? (
            <Badge variant="default">
              {t('ztc.home.bento.activeCount', '{{count}} running', { count: activeDelegations })}
            </Badge>
          ) : (
            <span className="text-3xs text-muted-foreground tabular-nums">
              {t('ztc.commandCenter.readiness.bots', '{{count}} Bots', { count: bots.length })}
            </span>
          )}
        </div>

        <div
          className={cn(
            'flex flex-col items-center gap-2 rounded-lg border border-border/70 bg-muted/20 p-3',
            layout === 'row' &&
              !showFinopsCard &&
              '@[40rem]:flex-row @[40rem]:items-center @[40rem]:gap-3'
          )}
        >
          <div
            className={cn(
              'flex w-full items-center justify-between gap-2 rounded-md border border-primary/35 bg-card px-2.5 py-1.5 text-xs',
              layout === 'row' && !showFinopsCard && '@[40rem]:w-64 @[40rem]:shrink-0'
            )}
          >
            <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
              <Crown
                className={cn(
                  'size-3.5 shrink-0',
                  chiefBot ? 'text-ztc-chart-3' : 'text-muted-foreground'
                )}
                aria-hidden
              />
              <span className="truncate">
                {chiefBot
                  ? chiefBot.name
                  : t('ztc.commandCenter.readiness.assignChief', 'Assign {{label}}', {
                      label: terms.chiefLabel
                    })}
              </span>
            </span>
            <Badge variant="outline">L1</Badge>
          </div>

          {visibleRoots.length > 0 ? (
            <>
              <div
                className={cn(
                  'h-2.5 w-px shrink-0 bg-border',
                  layout === 'row' && !showFinopsCard && '@[40rem]:h-px @[40rem]:w-4'
                )}
                aria-hidden
              />
              <div
                className={cn(
                  'grid w-full gap-1.5',
                  layout === 'row' && !showFinopsCard
                    ? visibleRoots.length === 1
                      ? 'grid-cols-1 @[40rem]:min-w-0 @[40rem]:flex-1'
                      : 'grid-cols-2 @[40rem]:min-w-0 @[40rem]:flex-1 @[40rem]:grid-cols-[repeat(auto-fit,minmax(10rem,1fr))]'
                    : visibleRoots.length === 1
                      ? 'grid-cols-1'
                      : 'grid-cols-2'
                )}
              >
                {visibleRoots.map((root, idx) => (
                  <div
                    key={root.department.deptId}
                    className={cn(
                      'flex min-w-0 items-center justify-between gap-1.5 rounded-md border border-border/80 bg-card px-2 py-1 text-2xs',
                      visibleRoots.length === 3 &&
                        idx === 2 &&
                        (layout === 'row' && !showFinopsCard
                          ? 'col-span-2 @[40rem]:col-span-1'
                          : 'col-span-2')
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          departmentAccentBarClass(root.department.accentToken)
                        )}
                        aria-hidden
                      />
                      <span className="truncate text-foreground">{root.department.name}</span>
                    </span>
                    <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                      {root.totalBotCount}
                    </span>
                  </div>
                ))}
              </div>
              {overflowCount > 0 ? (
                <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                  {t('ztc.home.bento.moreDepts', '+{{count}} more', { count: overflowCount })}
                </span>
              ) : null}
            </>
          ) : (
            <p
              className={cn(
                'px-1 pt-0.5 text-center text-2xs text-muted-foreground',
                layout === 'row' && !showFinopsCard && '@[40rem]:flex-1 @[40rem]:text-left'
              )}
            >
              {t(
                'ztc.home.bento.noDeptsYet',
                'No {{unit}} units yet — build your pyramid in Organization.',
                { unit: terms.departmentLabel }
              )}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-3xs text-muted-foreground tabular-nums">
            {t('ztc.org.pyramid.counts', '{{unit}}: {{depts}} · {{member}}: {{bots}}', {
              unit: terms.departmentLabel,
              depts: departments.length,
              member: terms.memberLabel,
              bots: bots.length
            })}
          </span>
          <Button size="xs" variant="ghost" onClick={() => onOpenOrg('org')}>
            <span>{t('ztc.home.bento.openOrg', 'Open Org')}</span>
            <ArrowRight className="size-3" aria-hidden />
          </Button>
        </div>
      </section>

      {showFinopsCard ? (
        <section
          aria-label={t('ztc.home.bento.finopsTitle', 'Model Mix & FinOps')}
          className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <Coins className="size-3.5 text-muted-foreground" aria-hidden />
              <span>{t('ztc.home.bento.finopsTitle', 'Model Mix & FinOps')}</span>
            </div>
            <Badge variant="secondary">{t('ztc.home.bento.window7d', '7d')}</Badge>
          </div>

          {offline ? (
            <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 px-3 py-3 text-center text-2xs text-muted-foreground">
              {t('ztc.home.bento.finopsOffline', 'Connect host to view live 7-day routing spend.')}
            </p>
          ) : hasRealFinops && finops ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-lg font-semibold text-foreground tabular-nums">
                      {quotaOnly
                        ? finops.totalQuotaUnits < 0.05
                          ? '<0.1×'
                          : `${Number(finops.totalQuotaUnits.toFixed(1))}×`
                        : formatFinopsUsd(totalSpend)}
                    </span>
                    <span className="text-3xs text-muted-foreground">{spendBasisLabel}</span>
                  </div>
                  {mixedSpendDetail ? (
                    <span className="text-3xs text-muted-foreground tabular-nums">
                      {mixedSpendDetail}
                    </span>
                  ) : null}
                </div>
                {savingsPct > 0 ? (
                  <Badge variant="secondary">
                    {t('ztc.home.bento.savedBadge', '~{{pct}}% saved', { pct: savingsPct })}
                  </Badge>
                ) : null}
              </div>

              <div
                className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
                role="img"
                aria-label={mixAriaLabel}
              >
                {barSegments.map(({ share, widthPct }) => (
                  <div
                    key={share.tier}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: FINOPS_TIER_FILL[share.tier]
                    }}
                    title={`${tierLabel(share.tier)}: ${share.label} (${share.calls})`}
                  />
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-3xs text-muted-foreground tabular-nums">
                {tierShares.map((share) => (
                  <span key={share.tier} className="inline-flex items-center gap-1">
                    <span
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: FINOPS_TIER_FILL[share.tier] }}
                      aria-hidden
                    />
                    <span>{tierLabel(share.tier)}</span>
                    <span className="font-medium text-foreground">{share.label}</span>
                  </span>
                ))}
              </div>
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 px-3 py-3 text-center text-2xs text-muted-foreground">
              {finopsError === 'upgrade'
                ? t(
                    'ztc.finops.upgradeRequired',
                    'This remote host needs Pelago v0.0.4 or newer to view model FinOps.'
                  )
                : t(
                    'ztc.home.bento.finopsUnavailable',
                    'Could not load 7-day routing metrics right now.'
                  )}
            </p>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-3xs text-muted-foreground tabular-nums">
              {hasRealFinops && finops
                ? t('ztc.home.bento.callsCount', '{{count}} routed calls', {
                    count: finops.totalCalls
                  })
                : null}
            </span>
            <Button size="xs" variant="ghost" onClick={onOpenModelRegistry}>
              <span>{t('ztc.home.bento.openModels', 'Model Registry')}</span>
              <ArrowRight className="size-3" aria-hidden />
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  )
}
