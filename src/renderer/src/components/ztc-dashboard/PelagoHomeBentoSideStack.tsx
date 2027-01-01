// Companion Bento cards on Pelago Home: Org Pulse mini hierarchy & the costs of this week.
import { useMemo } from 'react'
import { ArrowRight, Building2, Coins, Crown } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import { buildDepartmentTreeNodes } from '../../../../shared/ztc-bots/pelago-department-tree'
import { delegationBriefingCardId } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationInProgress, isDelegationOpen, isDelegationToResume } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import { finopsPeriodOf } from '../../../../shared/ztc-bots/pelago-finops-period'
import type { PelagoRoutableTier } from '../../../../shared/ztc-bots/pelago-model-registry-schema'
import { orgTermForCount } from '../../../../shared/ztc-bots/pelago-org-term-words'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from '../pelago-org/pelago-org-client'
import { PelagoResumeButton } from '../pelago-org/PelagoResumeButton'
import { departmentAccentBarClass, usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import {
  formatDelegationElapsed,
  formatDelegationNowDoing,
  formatDelegationWaitingLabel
} from '../pelago-org/pelago-delegation-progress-format'
import { finopsPeriodLabel } from '../pelago-org/pelago-finops-period-label'
import {
  formatHonestFinopsSavings,
  formatTransparentFinopsHeadline
} from '../pelago-org/pelago-finops-display'
import {
  computeFinopsTierShares,
  computeNormalizedBarWidths,
  FINOPS_TIER_FILL,
  usePelagoFinopsPreview
} from '../pelago-org/use-pelago-finops-preview'
import { PelagoHomeQuickLinksCard } from './PelagoHomeQuickLinksCard'

const MAX_VISIBLE_DEPTS = 4

export function PelagoHomeBentoSideStack({
  hostId,
  target,
  offline,
  bots,
  chiefBot,
  orgState,
  briefingCardIds,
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
  briefingCardIds?: ReadonlySet<string>
  refreshSeq: number
  layout: 'stack' | 'row'
  onOpenOrg: (section: ZtcDashboardSection) => void
  onOpenModelRegistry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const terms = usePelagoOrgTerminology(orgState?.orgTerminology, hostId)
  const departments = useMemo(() => orgState?.departments ?? [], [orgState?.departments])
  const deptTree = useMemo(() => buildDepartmentTreeNodes(departments, bots), [departments, bots])
  // What waits to be resumed stays in the list, where it can be resumed, but is not counted as in progress.
  const openDelegations = useMemo(
    () => (orgState?.delegations ?? []).filter(isDelegationOpen),
    [orgState?.delegations]
  )
  // Avoid duplicating tasks already rendered as Executive Briefing Cards in PelagoCardsSection.
  const nonDuplicatedTasks = useMemo(
    () =>
      openDelegations.filter(
        // A card says that its task waits to be resumed, but only here it can be resumed.
        (d) => isDelegationToResume(d) || !briefingCardIds?.has(delegationBriefingCardId(d.delegationId))
      ),
    [openDelegations, briefingCardIds]
  )
  const activeDelegations = openDelegations.filter(isDelegationInProgress).length
  const botNameById = useMemo(() => new Map(bots.map((b) => [b.id, b.name])), [bots])
  const { data: finops, error: finopsError } = usePelagoFinopsPreview({
    hostId,
    target,
    offline,
    scope: 'company',
    refreshSeq
  })

  const visibleRoots = deptTree.roots.slice(0, MAX_VISIBLE_DEPTS)
  const overflowCount = Math.max(0, deptTree.roots.length - MAX_VISIBLE_DEPTS)
  const tierShares = useMemo(() => (finops ? computeFinopsTierShares(finops) : []), [finops])
  const barSegments = useMemo(() => computeNormalizedBarWidths(tierShares), [tierShares])
  const hasRealFinops = Boolean(finops && finops.totalCalls > 0)
  const showFinopsCard = offline || Boolean(finopsError) || hasRealFinops
  const headline = useMemo(
    () => (finops ? formatTransparentFinopsHeadline(finops, t) : null),
    [finops, t]
  )
  const savings = useMemo(
    () => (finops ? formatHonestFinopsSavings(finops, t) : null),
    [finops, t]
  )

  const tierLabel = (tier: PelagoRoutableTier): string =>
    tier === 'economy'
      ? t('ztc.modelRegistry.tier.economy', 'Economy')
      : tier === 'frontier'
        ? t('ztc.modelRegistry.tier.frontier', 'Frontier')
        : t('ztc.modelRegistry.tier.balanced', 'Balanced')

  const mixAriaLabel =
    tierShares.length > 0
      ? `${t('ztc.home.bento.finopsTitle', 'Model use and cost')}: ${tierShares
          .map((s) => `${tierLabel(s.tier)} ${s.label}`)
          .join(', ')}`
      : t('ztc.home.bento.finopsTitle', 'Model use and cost')

  return (
    <div
      data-pelago-home-bento-side=""
      className={cn(
        layout === 'stack'
          ? 'flex flex-col gap-3.5'
          : 'grid grid-cols-1 gap-3.5 @[48rem]/rail-page:grid-cols-2'
      )}
    >
      <section
        aria-label={t('ztc.home.bento.orgPulseTitle', 'Org Pulse')}
        className="pelago-surface-card @container flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <Building2 className="size-3.5 text-primary" aria-hidden />
            <span>{t('ztc.home.bento.orgPulseTitle', 'Org Pulse')}</span>
          </div>
          {activeDelegations > 0 ? (
            <Badge variant="default">
              {t('ztc.home.bento.activeCount', '{{count}} in progress', { count: activeDelegations })}
            </Badge>
          ) : (
            <span className="text-3xs text-muted-foreground tabular-nums">
              {t('ztc.commandCenter.readiness.bots', '{{count}} employees', { count: bots.length })}
            </span>
          )}
        </div>

        <div className="pelago-inset-well flex flex-col items-center gap-2 rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="flex w-full items-center justify-between gap-2 rounded-md border border-primary/35 bg-card px-2.5 py-1.5 text-xs">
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
            {chiefBot ? <Badge variant="outline">{terms.chiefLabel}</Badge> : null}
          </div>

          {visibleRoots.length > 0 ? (
            <>
              <div className="h-2.5 w-0.5 shrink-0 bg-border" aria-hidden />
              <div
                className={cn(
                  'grid w-full gap-1.5',
                  visibleRoots.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
                )}
              >
                {visibleRoots.map((root, idx) => (
                  <div
                    key={root.department.deptId}
                    className={cn(
                      'flex min-w-0 items-center justify-between gap-1.5 rounded-md border border-border/80 bg-card px-2 py-1 text-2xs',
                      visibleRoots.length === 3 && idx === 2 && 'col-span-2'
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
            <p className="px-1 pt-0.5 text-center text-2xs text-muted-foreground">
              {t(
                'ztc.home.bento.noDeptsYet',
                'No {{unit}} yet. You can add one in Organization.',
                { unit: terms.departmentLabel }
              )}
            </p>
          )}
        </div>

        {nonDuplicatedTasks.length > 0 ? (
          <ul
            data-pelago-home-active-tasks=""
            className="flex flex-col gap-1.5"
          >
            {nonDuplicatedTasks.slice(0, 3).map((task) => {
              const assignee = botNameById.get(task.assigneeBotId) ?? task.assigneeBotId
              const waitingLabel = formatDelegationWaitingLabel(task.liveProgress, t)
              const nowDoing = formatDelegationNowDoing(task, t)
              const elapsed = formatDelegationElapsed(task.liveProgress?.elapsedMs, t)
              return (
                <li
                  key={task.delegationId}
                  data-pelago-home-active-task={task.delegationId}
                  className="flex flex-col gap-0.5 rounded-md border border-border/70 bg-muted/20 px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 items-center justify-between gap-1.5">
                    <span className="min-w-0 truncate text-2xs font-medium text-foreground">
                      {assignee} · {task.title}
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {waitingLabel ? (
                        <Badge variant="warning">
                          {waitingLabel}
                        </Badge>
                      ) : null}
                      {isDelegationToResume(task) ? (
                        <PelagoResumeButton target={target} sessionIds={task.liveProgress?.resumeSessionIds} />
                      ) : null}
                      {elapsed ? (
                        <span className="text-3xs text-muted-foreground tabular-nums">
                          {elapsed}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  {nowDoing ? (
                    <span className="truncate text-3xs text-muted-foreground" title={nowDoing}>
                      {nowDoing}
                    </span>
                  ) : null}
                </li>
              )
            })}
          </ul>
        ) : null}

        <div className="flex items-center justify-between gap-2">
          <span className="text-3xs text-muted-foreground tabular-nums">
            {t('ztc.org.pyramid.counts', '{{depts}} {{unit}} · {{bots}} {{member}}', {
              unit: orgTermForCount(terms.departmentLabel, departments.length, intlLocale),
              depts: departments.length,
              member: orgTermForCount(terms.memberLabel, bots.length, intlLocale),
              bots: bots.length
            })}
          </span>
          <Button type="button" size="xs" variant="ghost" onClick={() => onOpenOrg('org')}>
            <span>{t('ztc.home.bento.openOrg', 'Open Organization')}</span>
            <ArrowRight className="size-3" aria-hidden />
          </Button>
        </div>
      </section>

      {showFinopsCard ? (
        <section
          aria-label={t('ztc.home.bento.finopsTitle', 'Model use and cost')}
          className="pelago-surface-card flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
              <Coins className="size-3.5 text-muted-foreground" aria-hidden />
              <span>{t('ztc.home.bento.finopsTitle', 'Model use and cost')}</span>
            </div>
            <Badge variant="secondary">{finopsPeriodLabel(finopsPeriodOf(finops), t)}</Badge>
          </div>

          {offline ? (
            <p className="rounded-lg border border-dashed border-border/80 bg-muted/20 px-3 py-3 text-center text-2xs text-muted-foreground">
              {t('ztc.home.bento.finopsOffline', 'Connect the host to see the cost of this week.')}
            </p>
          ) : hasRealFinops && finops ? (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-baseline gap-1.5">
                    <span className="text-lg font-semibold text-foreground tabular-nums">
                      {headline?.primaryValue ?? '$0.00'}
                    </span>
                    <span className="text-3xs text-muted-foreground">
                      {headline?.primaryBasisLabel ?? t('pelago.finops.basis.measured', 'Actual cost')}
                    </span>
                  </div>
                  {headline && headline.secondaryBadges.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1">
                      {headline.secondaryBadges.map((badge) => (
                        <Badge key={`${badge.kind}:${badge.text}`} variant="outline">
                          <span className="text-3xs tabular-nums">{badge.text}</span>
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </div>
                {savings?.compactBadge ? (
                  <Badge
                    variant={savings.kind === 'saved' ? 'secondary' : 'outline'}
                    className="shrink-0"
                    title={savings.tooltip ?? undefined}
                    data-pelago-finops-savings-badge={savings.kind}
                  >
                    {savings.compactBadge}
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
                    'This remote host needs Pelago v0.0.4 or newer to show model use.'
                  )
                : t(
                    'ztc.home.bento.finopsUnavailable',
                    'The cost of this week cannot be loaded right now.'
                  )}
            </p>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-3xs text-muted-foreground tabular-nums">
              {hasRealFinops && finops
                ? t('ztc.home.bento.callsCount', '{{count}} model calls', {
                    count: finops.totalCalls,
                    defaultValue_one: '{{count}} model call'
                  })
                : null}
            </span>
            <Button type="button" size="xs" variant="ghost" onClick={onOpenModelRegistry}>
              <span>{t('ztc.home.bento.openModels', 'Model Routing Center')}</span>
              <ArrowRight className="size-3" aria-hidden />
            </Button>
          </div>
        </section>
      ) : (
        <PelagoHomeQuickLinksCard
          onOpenOrg={onOpenOrg}
          onOpenModelRegistry={onOpenModelRegistry}
        />
      )}
    </div>
  )
}
