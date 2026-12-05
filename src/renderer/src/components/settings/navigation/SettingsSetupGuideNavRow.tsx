// Dismissible top onboarding-checklist row inside SettingsSidebar (pane stays reachable via search after hiding).
import { X } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { SetupGuideProgressRing } from '../../setup-guide/SetupGuideProgressRing'
import type { SettingsSetupGuideProgress } from '../setup-guide/settings-setup-guide-progress'

export function SettingsSetupGuideNavRow({
  progress,
  setupActive,
  onSelect,
  onDismiss
}: {
  progress: SettingsSetupGuideProgress
  setupActive: boolean
  onSelect: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const dismissLabel = t(
    'ztc.settings.dismissChecklist',
    'Hide checklist (still available via search)'
  )
  return (
    <div className="group flex items-center gap-1">
      <button
        type="button"
        aria-current={setupActive ? 'page' : undefined}
        aria-label={t(
          'auto.components.settings.SettingsSidebar.82db1b7de4',
          'Onboarding checklist, {{value0}} of {{value1}} done. Show setup guide.',
          { value0: progress.doneCount, value1: progress.total }
        )}
        onClick={onSelect}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50 motion-reduce:transition-none',
          setupActive
            ? 'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground'
            : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
        )}
      >
        <SetupGuideProgressRing
          done={progress.doneCount}
          total={progress.total}
          sizeClassName="size-4"
          tooltipLabel={t(
            'auto.components.settings.SettingsSidebar.progressComplete',
            '{{value0}}/{{value1}} complete',
            { value0: progress.doneCount, value1: progress.total }
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[13px] font-medium leading-4">
            {t('auto.components.settings.SettingsSidebar.6503182299', 'Onboarding checklist')}
          </span>
        </span>
      </button>
      {setupActive ? null : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={onDismiss}
              aria-label={dismissLabel}
              className="flex size-6 shrink-0 items-center justify-center rounded-md text-worktree-sidebar-foreground/60 outline-none transition-colors hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring motion-reduce:transition-none can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:group-focus-within:opacity-100"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right" sideOffset={6}>
            {dismissLabel}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  )
}
