import React from 'react'
import { TriangleAlert } from 'lucide-react'
import type { AutomationTrialState } from '../../../../../shared/automations/automation-definition'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

// Why: a direct grid item so truncate clips; pr-1 widens the 12px column gap to 16px before Last run.
const CELL_CLASS = 'min-w-0 truncate pr-1'

/** Next run, or why there isn't one: paused, trialed, moved, needs migration, or setup awaiting review. */
export function AutomationListNextRunCell({
  enabled,
  trial,
  nextRunLabel,
  nextRunTitle,
  movedToDistro = null,
  needsMigration = false,
  setupSkipped = false
}: {
  enabled: boolean
  trial?: AutomationTrialState
  nextRunLabel: string
  /** The full date behind the compact label. */
  nextRunTitle?: string
  /** A moved project's local copy: the host runs it, never this computer. */
  movedToDistro?: string | null
  /** A copy its host's Orca server now serves: it runs only once migrated. */
  needsMigration?: boolean
  /** The last run skipped setup whose commands changed and still need approval. */
  setupSkipped?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  if (movedToDistro) {
    const label = t('sidebar.wslMoved.automationRunsOnHost', 'Runs on the {{distro}} host', {
      distro: movedToDistro
    })
    return (
      <span className={cn(CELL_CLASS, 'text-muted-foreground')} title={label}>
        {label}
      </span>
    )
  }
  if (!enabled && trial?.kind === 'new') {
    const label =
      trial.status === 'running'
        ? t('automations.trial.tryingNow', 'Trying once…')
        : trial.status === 'failed'
          ? t('automations.trial.failedBadge', 'Trial failed, not enabled')
          : t('automations.trial.triedNotEnabled', 'Tried, not enabled yet')
    return (
      <span
        data-testid="automation-list-trial-status"
        className={cn(CELL_CLASS, 'inline-flex items-center gap-1.5 text-status-warning-text')}
        title={label}
      >
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full bg-status-warning"
        />
        <span className="truncate">{label}</span>
      </span>
    )
  }
  if (!enabled) {
    return (
      <span className={cn(CELL_CLASS, 'inline-flex items-center gap-1.5 text-muted-foreground')}>
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full border border-muted-foreground"
        />
        <span className="truncate">
          {t('auto.components.automations.AutomationDetail.b09b2384fd', 'Paused')}
        </span>
      </span>
    )
  }
  if (needsMigration) {
    const label = t(
      'auto.components.automations.AutomationDetail.needsMigration',
      'Needs migration'
    )
    return (
      <span className={cn(CELL_CLASS, 'text-status-warning-text')} title={label}>
        {label}
      </span>
    )
  }
  if (setupSkipped) {
    return (
      <span
        className={cn(CELL_CLASS, 'inline-flex items-center gap-1 text-status-warning-text')}
        title={t(
          'automations.setupTrust.listSkippedTitle',
          "The last run skipped setup because its branch's orca.yaml setup commands changed. Review them from the actions menu."
        )}
      >
        <TriangleAlert className="size-3.5 shrink-0" />
        <span className="truncate">{t('automations.setupTrust.listSkipped', 'Setup skipped')}</span>
      </span>
    )
  }
  if (trial?.kind === 'edit') {
    const editLabel =
      trial.status === 'running'
        ? t('automations.trial.editTrialRunning', 'Trying new version…')
        : trial.status === 'failed'
          ? t('automations.trial.editTrialFailed', 'New version trial failed')
          : t('automations.trial.editTrialPending', 'New version tried')
    return (
      <span
        className={cn(CELL_CLASS, 'flex flex-col')}
        title={`${nextRunTitle ?? nextRunLabel} · ${editLabel}`}
      >
        <span className="truncate tabular-nums text-muted-foreground">{nextRunLabel}</span>
        <span
          data-testid="automation-list-edit-trial-status"
          className="truncate text-[11px] text-status-warning-text"
        >
          {editLabel}
        </span>
      </span>
    )
  }
  return (
    <span
      className={cn(CELL_CLASS, 'tabular-nums text-muted-foreground')}
      title={nextRunTitle ?? nextRunLabel}
    >
      {nextRunLabel}
    </span>
  )
}
