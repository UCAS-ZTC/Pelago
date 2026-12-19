// Zero-bloat Empty State (0 employees) and serene executive greeting header for Pelago Company Desk Briefing.
import { useState } from 'react'
import { Compass, FolderPlus, ListTodo, RefreshCw, UserPlus } from 'lucide-react'
import { usePelagoFounderLabel } from '@/components/pelago-org/use-pelago-founder-label'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import logo from '../../../../resources/logo.svg'

export function PelagoBriefingEmptyState({
  onHireEmployee,
  onOpenBlueprints,
  onOpenFolder
}: {
  onHireEmployee: () => void
  onOpenBlueprints: () => void
  onOpenFolder: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      data-pelago-briefing-empty=""
      className="mx-auto flex min-h-[min(64vh,540px)] w-full max-w-[min(44rem,100%)] flex-col items-center justify-center gap-6 px-4 py-12 text-center"
    >
      <div className="flex size-14 items-center justify-center rounded-2xl border border-border bg-foreground text-background shadow-sm">
        <img src={logo} alt="" aria-hidden className="size-8 dark:invert" />
      </div>

      <div className="space-y-2">
        <h2 className="text-xl font-semibold tracking-tight text-foreground">
          {t('pelago.briefing.emptyTitle', 'Start your AI company')}
        </h2>
        <p className="mx-auto max-w-[56ch] text-xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.briefing.emptyDesc',
            'Hire persistent AI employees who share your team memory and switch losslessly across 23 models. Real reports and decisions will appear here automatically.'
          )}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <Button type="button" size="sm" onClick={onHireEmployee}>
          <UserPlus className="size-3.5" aria-hidden />
          <span>{t('pelago.briefing.ctaHire', 'Hire Chief / First Employee')}</span>
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onOpenBlueprints}>
          <Compass className="size-3.5" aria-hidden />
          <span>{t('pelago.briefing.ctaBlueprint', 'Choose Blueprint')}</span>
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onOpenFolder}>
          <FolderPlus className="size-3.5" aria-hidden />
          <span>{t('pelago.briefing.ctaFolder', 'Open Code Folder')}</span>
        </Button>
      </div>
    </div>
  )
}

function greetingKeyForHour(hour: number): { key: string; fallback: string } {
  if (hour < 12) {
    return { key: 'pelago.briefing.greetMorning', fallback: 'Good morning, {{name}}' }
  }
  if (hour < 18) {
    return { key: 'pelago.briefing.greetAfternoon', fallback: 'Good afternoon, {{name}}' }
  }
  return { key: 'pelago.briefing.greetEvening', fallback: 'Good evening, {{name}}' }
}

export function PelagoBriefingHeader({
  hostId,
  rawTerminology,
  botCount,
  pendingApprovalCount,
  activeDelegationCount,
  showOverview,
  refreshBusy,
  centered = false,
  digestSlot,
  onToggleOverview,
  onRefresh
}: {
  hostId: string
  rawTerminology?: PelagoOrgTerminology | null
  botCount: number
  pendingApprovalCount: number
  activeDelegationCount: number
  showOverview: boolean
  refreshBusy: boolean
  centered?: boolean
  digestSlot?: React.ReactNode
  onToggleOverview: () => void
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const founder = usePelagoFounderLabel(hostId, rawTerminology)
  const [hour] = useState(() => new Date().getHours())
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
          : 'flex flex-wrap items-end justify-between gap-3'
      }
    >
      <div className="space-y-0.5">
        <h2 className="text-lg font-semibold tracking-tight text-foreground">
          {t(greeting.key, greeting.fallback, { name: founder.label })}
        </h2>
        <p className="text-xs text-muted-foreground tabular-nums">{summary}</p>
      </div>
      <div className="flex items-center gap-1.5">
        {digestSlot}
        <Button
          type="button"
          size="xs"
          variant={showOverview ? 'secondary' : 'ghost'}
          aria-pressed={showOverview}
          onClick={onToggleOverview}
        >
          <ListTodo className="size-3.5" aria-hidden />
          <span>{t('ztc.commandCenter.tasksAndRoutines', 'Tasks & Routines')}</span>
        </Button>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={refreshBusy}
          aria-label={t('ztc.commandCenter.refresh', 'Refresh dashboard')}
          onClick={onRefresh}
        >
          <RefreshCw className={refreshBusy ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden />
        </Button>
      </div>
    </div>
  )
}
