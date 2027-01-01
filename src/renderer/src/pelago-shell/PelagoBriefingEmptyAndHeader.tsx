// Serene executive greeting header for Pelago Company Desk Briefing (plus empty-state re-export).
import { useCallback } from 'react'
import { ListTodo, RefreshCw } from 'lucide-react'
import { usePelagoFounderLabel } from '@/components/pelago-org/use-pelago-founder-label'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import type { PelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'

export { PelagoBriefingEmptyState } from './PelagoBriefingEmptyState'

export function greetingKeyForHour(hour: number): { key: string; fallback: string } {
  // Past midnight is still a late evening for whoever is up.
  if (hour >= 5 && hour < 12) {
    return { key: 'pelago.briefing.greetMorning', fallback: 'Good morning, {{name}}' }
  }
  if (hour >= 12 && hour < 18) {
    return { key: 'pelago.briefing.greetAfternoon', fallback: 'Good afternoon, {{name}}' }
  }
  return { key: 'pelago.briefing.greetEvening', fallback: 'Good evening, {{name}}' }
}

export function PelagoBriefingHeader({
  hostId,
  rawTerminology,
  botCount,
  waitingForModelCount = 0,
  unfinishedWorkCount = 0,
  pendingApprovalCount,
  activeDelegationCount,
  showOverview,
  refreshBusy,
  centered = false,
  briefingDateText,
  digestSlot,
  emergencyStopSlot,
  onOpenInProgress,
  onToggleOverview,
  onRefresh
}: {
  hostId: string
  rawTerminology?: PelagoOrgTerminology | null
  botCount: number
  /** Employees that cannot work until an AI model is connected. */
  waitingForModelCount?: number
  /** Scheduled tasks whose latest run failed and that the reader has not acknowledged. */
  unfinishedWorkCount?: number
  pendingApprovalCount: number
  activeDelegationCount: number
  showOverview: boolean
  refreshBusy: boolean
  centered?: boolean
  /** When set, renders the slim greeting + localized date header instead of the legacy status summary line. */
  briefingDateText?: string
  digestSlot?: React.ReactNode
  emergencyStopSlot?: React.ReactNode
  /** Opens the tasks counted by `activeDelegationCount`. */
  onOpenInProgress?: () => void
  onToggleOverview: () => void
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const founder = usePelagoFounderLabel(hostId, rawTerminology)
  const hour = useNowSnapshot(
    60_000,
    useCallback((now: number) => new Date(now).getHours(), [])
  )
  const greeting = greetingKeyForHour(hour)

  const summary =
    pendingApprovalCount > 0 || activeDelegationCount > 0
      ? botCount === 1
        ? t(
            'pelago.briefing.summaryActiveOne',
            '{{bots}} employee · {{pending}} pending · {{running}} active',
            {
              bots: botCount,
              pending: pendingApprovalCount,
              running: activeDelegationCount
            }
          )
        : t(
            'pelago.briefing.summaryActive',
            '{{bots}} employees · {{pending}} pending · {{running}} active',
            {
              bots: botCount,
              pending: pendingApprovalCount,
              running: activeDelegationCount
            }
          )
      : waitingForModelCount > 0
        ? waitingForModelCount >= botCount
          ? t(
              'pelago.connectModel.summaryNone',
              'No employee can work until an AI model is connected'
            )
          : t(
              'pelago.connectModel.summarySome',
              '{{ready}} ready · {{waiting}} waiting for an AI model',
              { ready: botCount - waitingForModelCount, waiting: waitingForModelCount }
            )
        : unfinishedWorkCount > 0
          ? t(
              'pelago.briefing.summaryFailedSchedules',
              '{{bots}} ready · Automatic work that did not finish: {{failed}}',
              { bots: botCount, failed: unfinishedWorkCount }
            )
          : botCount === 1
          ? t('pelago.briefing.summaryQuietOne', '{{bots}} employee ready · All clear', {
              bots: botCount
            })
          : t('pelago.briefing.summaryQuiet', '{{bots}} employees ready · All clear', {
              bots: botCount
            })

  return (
    <div
      data-pelago-briefing-header=""
      className={
        centered
          ? 'flex flex-col items-center gap-3 text-center'
          : 'flex flex-wrap items-center justify-between gap-3'
      }
    >
      {briefingDateText && !centered ? (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <h2 className="break-words text-[19px] font-semibold tracking-tight text-foreground sm:text-[22px]">
            {t(greeting.key, greeting.fallback, { name: founder.label })}
          </h2>
          <span
            data-pelago-briefing-date=""
            className="text-sm text-muted-foreground tabular-nums"
          >
            {briefingDateText}
          </span>
        </div>
      ) : (
        <div className="min-w-0 space-y-0.5">
          <h2
            className={
              centered
                ? 'break-words text-xl font-semibold tracking-tight text-foreground'
                : 'break-words text-lg font-semibold tracking-tight text-foreground'
            }
          >
            {t(greeting.key, greeting.fallback, { name: founder.label })}
          </h2>
          <p className="text-xs text-muted-foreground tabular-nums">{summary}</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {digestSlot}
        {onOpenInProgress && activeDelegationCount > 0 ? (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            data-pelago-briefing-in-progress={activeDelegationCount}
            onClick={onOpenInProgress}
          >
            <span className="tabular-nums">
              {t('pelago.briefing.inProgressCount', '{{count}} in progress', {
                count: activeDelegationCount
              })}
            </span>
          </Button>
        ) : null}
        <Button
          type="button"
          size="xs"
          variant={showOverview ? 'secondary' : 'ghost'}
          aria-pressed={showOverview}
          onClick={onToggleOverview}
        >
          <ListTodo className="size-3.5" aria-hidden />
          <span>{t('ztc.commandCenter.tasksAndRoutines', 'Tasks & schedules')}</span>
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={refreshBusy}
          aria-label={t('ztc.commandCenter.refresh', 'Refresh dashboard')}
          onClick={onRefresh}
        >
          <RefreshCw
            className={refreshBusy ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'}
            aria-hidden
          />
        </Button>
        {emergencyStopSlot ? (
          <>
            <span className="mx-1 h-4 w-px shrink-0 bg-border" aria-hidden />
            {emergencyStopSlot}
          </>
        ) : null}
      </div>
    </div>
  )
}
