// Pure SVG per-department delivery & efficiency summary card computed live from org delegations.
import { useMemo } from 'react'
import { BarChart3, GitBranch } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import {
  computeDepartmentEfficiency,
  type DepartmentEfficiencyRow
} from './pelago-department-efficiency'
import { averageTimeWords } from './pelago-average-time-words'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { departmentAccentBarClass, usePelagoOrgTerminology } from './pelago-org-display'
import { useTaskTallies } from './pelago-task-tallies-store'

const BAR_VIEW_WIDTH = 240
const BAR_HEIGHT = 10

function StackedEfficiencyBarSvg({
  row,
  scaleMax,
  ariaLabel
}: {
  row: DepartmentEfficiencyRow
  scaleMax: number
  ariaLabel: string
}): React.JSX.Element {
  const denom = Math.max(scaleMax, 1)
  const wAccepted = (row.accepted / denom) * BAR_VIEW_WIDTH
  const wSubmitted = (row.submitted / denom) * BAR_VIEW_WIDTH
  const wActive = (row.active / denom) * BAR_VIEW_WIDTH
  const wStalled = (row.stalled / denom) * BAR_VIEW_WIDTH
  const wFailed = (row.failed / denom) * BAR_VIEW_WIDTH
  const xSubmitted = wAccepted
  const xActive = xSubmitted + wSubmitted
  const xStalled = xActive + wActive
  const xFailed = xStalled + wStalled

  return (
    <svg
      role="img"
      aria-label={ariaLabel}
      viewBox={`0 0 ${BAR_VIEW_WIDTH} ${BAR_HEIGHT}`}
      preserveAspectRatio="none"
      className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <title>{ariaLabel}</title>
      {wAccepted > 0 ? (
        <rect
          data-segment="accepted"
          x={0}
          y={0}
          width={wAccepted}
          height={BAR_HEIGHT}
          fill="var(--status-success)"
        />
      ) : null}
      {wSubmitted > 0 ? (
        <rect
          data-segment="submitted"
          x={xSubmitted}
          y={0}
          width={wSubmitted}
          height={BAR_HEIGHT}
          fill="var(--ztc-chart-2)"
        />
      ) : null}
      {wActive > 0 ? (
        <rect
          data-segment="active"
          x={xActive}
          y={0}
          width={wActive}
          height={BAR_HEIGHT}
          fill="var(--ztc-chart-1)"
        />
      ) : null}
      {wStalled > 0 ? (
        <rect
          data-segment="stalled"
          x={xStalled}
          y={0}
          width={wStalled}
          height={BAR_HEIGHT}
          fill="var(--status-warning-text)"
        />
      ) : null}
      {wFailed > 0 ? (
        <rect
          data-segment="failed"
          x={xFailed}
          y={0}
          width={wFailed}
          height={BAR_HEIGHT}
          fill="var(--destructive)"
        />
      ) : null}
    </svg>
  )
}

export function PelagoDepartmentEfficiencyCard({
  hostId,
  target,
  departments,
  bots,
  delegations,
  onOpenOrgChart
}: {
  hostId: string
  target: PelagoOrgRpcTarget
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  /** The newest tasks the window has; the host counts them all. */
  delegations: readonly PelagoDelegationRecord[]
  onOpenOrgChart?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const unassignedLabel = t('ztc.org.efficiency.unassignedRow', 'Employees without a department')

  const { tallies, loading } = useTaskTallies(
    normalizeExecutionHostId(hostId) ?? LOCAL_EXECUTION_HOST_ID,
    target,
    delegations
  )
  const summary = useMemo(
    () => computeDepartmentEfficiency(departments, bots, tallies ?? [], unassignedLabel),
    [bots, departments, tallies, unassignedLabel]
  )

  const hasManagerReview = summary.submitted > summary.submittedForOwner
  const reviewLabel = hasManagerReview
    ? t('pelago.org.efficiency.kpiAwaitingReview', 'Awaiting review')
    : t('pelago.org.efficiency.kpiAwaitingOwner', 'Waiting for your review')
  const reviewSub =
    hasManagerReview && summary.submittedForOwner > 0
      ? t('pelago.org.efficiency.awaitingOwnerSub', '{{count}} for you', {
          count: summary.submittedForOwner
        })
      : null

  const kpis: { id: string; label: string; value: string; sub?: string | null }[] = [
    { id: 'total', label: t('ztc.org.efficiency.kpiTotal', 'All tasks'), value: String(summary.total) },
    {
      id: 'accepted',
      label: t('ztc.org.efficiency.kpiAccepted', 'Finished and accepted'),
      value: String(summary.accepted)
    },
    { id: 'submitted', label: reviewLabel, value: String(summary.submitted), sub: reviewSub },
    { id: 'active', label: t('ztc.org.efficiency.kpiActive', 'Active'), value: String(summary.active) },
    {
      id: 'issues',
      label: t('ztc.org.efficiency.kpiIssues', 'No progress or failed'),
      value: String(summary.stalled + summary.failed)
    }
  ]

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <BarChart3 className="size-4 shrink-0 text-primary" aria-hidden />
              <CardTitle>
                {t('ztc.org.efficiency.title', 'Tasks by {{unit}}', {
                  unit: terms.departmentLabel
                })}
              </CardTitle>
              {summary.reworkCount > 0 ? (
                <Badge variant="outline">
                  {t('ztc.org.efficiency.reworkBadge', '{{count}} reworks', {
                    count: summary.reworkCount
                  })}
                </Badge>
              ) : null}
            </div>
            <CardDescription>
              {t(
                'ztc.org.efficiency.desc',
                'How many tasks each {{unit}} was given, how many are finished and how many are still open.',
                { unit: terms.departmentLabel }
              )}
            </CardDescription>
          </div>
          {onOpenOrgChart ? (
            <Button type="button" size="xs" variant="outline" onClick={onOpenOrgChart}>
              <GitBranch className="size-3" aria-hidden />
              <span>{t('ztc.blueprints.viewOrgBtn', 'Open Org Chart')}</span>
            </Button>
          ) : null}
        </div>
      </CardHeader>

      <CardContent>
        <div className="@container flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 @xl:grid-cols-3 @2xl:grid-cols-5">
            {(tallies === null ? [] : kpis).map((kpi) => (
              <div
                key={kpi.id}
                data-efficiency-kpi={kpi.id}
                className="rounded-md border border-border/70 bg-muted/20 px-2.5 py-1.5"
              >
                <div className="text-3xs text-muted-foreground">{kpi.label}</div>
                <div className="flex flex-wrap items-baseline gap-1.5">
                  <span className="text-sm font-semibold text-foreground tabular-nums">
                    {kpi.value}
                  </span>
                  {kpi.sub ? (
                    <span className="text-3xs text-muted-foreground tabular-nums">{kpi.sub}</span>
                  ) : null}
                </div>
              </div>
            ))}
          </div>

          {tallies === null ? (
            <p className="text-2xs text-muted-foreground">
              {loading
                ? t('pelago.org.efficiency.counting', 'Counting the tasks…')
                : t(
                    'pelago.org.efficiency.notCounted',
                    'There are no totals: only the newest tasks are known here.'
                  )}
            </p>
          ) : summary.total === 0 ? (
            <div className="rounded-md border border-dashed border-border px-3 py-4 text-center text-2xs text-muted-foreground">
              {t(
                'ztc.org.efficiency.empty',
                'No delegated tasks yet. Once you hand out work, results for each {{unit}} appear here.',
                { unit: terms.departmentLabel }
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-2">
                {summary.rows.map((row) => {
                  const submittedForManager = row.submitted - row.submittedForOwner
                  const barAria = t(
                    'pelago.org.efficiency.barAriaWithReview',
                    '{{name}}: {{accepted}} accepted, {{submitted}} awaiting review, {{active}} active, {{stalled}} without progress, {{failed}} failed',
                    {
                      name: row.name,
                      accepted: row.accepted,
                      submitted: row.submitted,
                      active: row.active,
                      stalled: row.stalled,
                      failed: row.failed
                    }
                  )
                  return (
                    <div
                      key={row.id}
                      className="grid grid-cols-1 items-center gap-1.5 @2xl:grid-cols-[minmax(8rem,12rem)_minmax(5rem,1fr)_auto]"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          aria-hidden
                          className={cn(
                            'size-2 shrink-0 rounded-full',
                            departmentAccentBarClass(row.accentToken)
                          )}
                        />
                        <span className="truncate text-xs font-medium text-foreground">
                          {row.name}
                        </span>
                        <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                          {t('ztc.org.efficiency.memberCount', '{{count}} people', {
                            count: row.memberCount
                          })}
                        </span>
                      </div>

                      <StackedEfficiencyBarSvg
                        row={row}
                        scaleMax={summary.maxRowTotal}
                        ariaLabel={barAria}
                      />

                      <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-3xs text-muted-foreground tabular-nums">
                        <span className="font-medium text-foreground">
                          {t('ztc.org.efficiency.acceptedOfTotal', '{{accepted}}/{{total}} done', {
                            accepted: row.accepted,
                            total: row.total
                          })}
                        </span>
                        {row.submittedForOwner > 0 ? (
                          <span className="text-ztc-chart-2">
                            {t(
                              'pelago.org.efficiency.awaitingOwnerShort',
                              '{{count}} awaiting your review',
                              { count: row.submittedForOwner }
                            )}
                          </span>
                        ) : null}
                        {submittedForManager > 0 ? (
                          <span className="text-ztc-chart-2">
                            {t(
                              'pelago.org.efficiency.awaitingReviewShort',
                              '{{count}} awaiting review',
                              { count: submittedForManager }
                            )}
                          </span>
                        ) : null}
                        {row.stalled > 0 ? (
                          <span className="text-status-warning-text">
                            {t('ztc.org.efficiency.stalledShort', '{{count}} without progress', {
                              count: row.stalled
                            })}
                          </span>
                        ) : null}
                        {row.failed > 0 ? (
                          <span className="text-destructive">
                            {t('ztc.org.efficiency.failedShort', '{{count}} failed', {
                              count: row.failed
                            })}
                          </span>
                        ) : null}
                        {row.avgCycleMinutes !== null ? (
                          <span>{averageTimeWords(row.avgCycleMinutes, t)}</span>
                        ) : null}
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-2 text-3xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <span aria-hidden className="size-2 rounded-full bg-status-success" />
                  <span>{t('ztc.org.efficiency.kpiAccepted', 'Finished and accepted')}</span>
                </span>
                <span className="flex items-center gap-1">
                  <span aria-hidden className="size-2 rounded-full bg-ztc-chart-2" />
                  <span>{reviewLabel}</span>
                </span>
                <span className="flex items-center gap-1">
                  <span aria-hidden className="size-2 rounded-full bg-ztc-chart-1" />
                  <span>{t('ztc.org.efficiency.kpiActive', 'Active')}</span>
                </span>
                <span className="flex items-center gap-1">
                  <span aria-hidden className="size-2 rounded-full bg-status-warning-text" />
                  <span>{t('ztc.org.efficiency.legendStalled', 'No progress')}</span>
                </span>
                <span className="flex items-center gap-1">
                  <span aria-hidden className="size-2 rounded-full bg-destructive" />
                  <span>{t('ztc.org.efficiency.legendFailed', 'Failed or needs a manager')}</span>
                </span>
              </div>
            </>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
