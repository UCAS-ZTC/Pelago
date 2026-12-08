// Disclosure button toggling low-frequency IDE settings panes inside SettingsSidebar.
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'

export function PelagoSettingsAdvancedToggle({
  expanded,
  hiddenCount,
  onToggle
}: {
  expanded: boolean
  hiddenCount: number
  onToggle: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (hiddenCount === 0 && !expanded) {
    return null
  }
  return (
    <button
      type="button"
      data-pelago-settings-advanced-toggle=""
      aria-expanded={expanded}
      onClick={onToggle}
      className="flex w-full items-center justify-between gap-2 rounded-lg border border-worktree-sidebar-border bg-worktree-sidebar-accent/45 px-3 py-1.5 text-left text-xs font-medium text-worktree-sidebar-foreground/90 transition-colors hover:bg-worktree-sidebar-accent hover:text-worktree-sidebar-accent-foreground focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50 focus-visible:outline-none"
    >
      <span className="truncate">
        {expanded
          ? t('pelago.settings.hideAdvanced', 'Hide advanced options')
          : t('pelago.settings.showAdvanced', 'Advanced options ({{count}})', {
              count: hiddenCount
            })}
      </span>
      {expanded ? (
        <ChevronDown className="size-3.5 shrink-0" aria-hidden />
      ) : (
        <ChevronRight className="size-3.5 shrink-0" aria-hidden />
      )}
    </button>
  )
}
