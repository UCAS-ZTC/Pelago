// Pure SVG per-department delivery & efficiency summary card computed live from org delegations.
import { useMemo } from 'react'
import { BarChart3, GitBranch } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import {
  computeDepartmentEfficiency,
  type DepartmentEfficiencyRow
} from './pelago-department-efficiency'
import { departmentAccentBarClass, usePelagoOrgTerminology } from './pelago-org-display'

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
  const wActive = (row.active / denom) * BAR_VIEW_WIDTH
  const wStalled = (row.stalled / denom) * BAR_VIEW_WIDTH
  const wFailed = (row.failed / denom) * BAR_VIEW_WIDTH
  const xActive = wAccepted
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
        <rect x={0} y={0} width={wAccepted} height={BAR_HEIGHT} fill="var(--status-success)" />
      ) : null}
      {wActive > 0 ? (
        <rect x={xActive} y={0} width={wActive} height={BAR_HEIGHT} fill="var(--ztc-chart-1)" />
      ) : null}
      {wStalled > 0 ? (
        <rect
          x={xStalled}
          y={0}
          width={wStalled}
          height={BAR_HEIGHT}
          fill="var(--status-warning-text)"
        />
      ) : null}
      {wFailed > 0 ? (
        <rect x={xFailed} y={0} width={wFailed} height={BAR_HEIGHT} fill="var(--destructive)" />
      ) : null}
    </svg>
  )
}

export function PelagoDepartmentEfficiencyCard({
  hostId,
  departments,
  bots,
  delegations,
  onOpenOrgChart
}: {
  hostId: string
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  delegations: readonly PelagoDelegationRecord[]
  onOpenOrgChart?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const unassignedLabel = t('ztc.org.efficiency.unassignedRow', 'Employees without a department')

  const summary = useMemo(
    () => computeDepartmentEfficiency(departments, bots, delegations, unassignedLabel),
    [bots, delegations, departments, unassignedLabel]
  )

  const kpis = [
    { label: t('ztc.org.efficiency.kpiTotal', 'All tasks'), value: String(summary.total) },
    {
      label: t('ztc.org.efficiency.kpiAccepted', 'Finished and accepted'),
      value: String(summary.accepted)
    },
    { label: t('ztc.org.efficiency.kpiActive', 'Active'), value: String(summary.active) },
    {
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
          <div className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
            {kpis.map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-md border border-border/70 bg-muted/20 px-2.5 py-1.5"
              >
                <div className="text-3xs text-muted-foreground">{kpi.label}</div>
                <div className="text-sm font-semibold text-foreground tabular-nums">
                  {kpi.value}
                </div>
              </div>
            ))}
          </div>

          {summary.total === 0 ? (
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
                  const barAria = t(
                    'ztc.org.efficiency.barAria',
                    '{{name}}: {{accepted}} accepted, {{active}} active, {{stalled}} stalled, {{failed}} failed',
                    {
                      name: row.name,
                      accepted: row.accepted,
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
                          <span>
                            {t('ztc.org.efficiency.avgCycleShort', '{{min}} min on average', {
                              min: row.avgCycleMinutes
                            })}
                          </span>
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
