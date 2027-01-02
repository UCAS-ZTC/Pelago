// Pages of the company window inside the search of Settings, and the three ways out at the foot of its sidebar.
import { ArrowUpRight, Bot, HardDrive, Layers } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { goToPelagoPlace, pelagoGroupName } from '@/pelago-shell/pelago-page-places'
import {
  exitSettingsAndRun,
  openDiskSpace,
  type PelagoDomainJumpEntry
} from './pelago-settings-domain-jumps'

export function PelagoSettingsSearchDomainJumps({
  matches,
  selectedIndex,
  getOptionId,
  hasSettingsResults
}: {
  matches: readonly PelagoDomainJumpEntry[]
  selectedIndex: number
  getOptionId: (index: number) => string
  hasSettingsResults: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (matches.length === 0) {
    return null
  }

  return (
    <div
      data-pelago-settings-domain-jumps=""
      className={cn(
        'space-y-1',
        hasSettingsResults && 'mb-2 border-b border-worktree-sidebar-divider pb-2'
      )}
    >
      <p
        role="presentation"
        className="px-3 pt-1 text-3xs font-medium tracking-wider text-muted-foreground uppercase"
      >
        {t('ztc.settings.jumpToWorkspace', 'In other workspaces')}
      </p>
      {matches.map((entry, index) => {
        const Icon = entry.icon
        const isSelected = index === selectedIndex
        return (
          <button
            key={entry.id}
            id={getOptionId(index)}
            type="button"
            role="option"
            tabIndex={-1}
            aria-selected={isSelected}
            data-current={isSelected ? 'true' : undefined}
            onMouseDown={(event) => event.preventDefault()}
            onClick={entry.run}
            className={cn(
              'flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs text-worktree-sidebar-foreground outline-none transition-colors',
              isSelected
                ? 'bg-worktree-sidebar-accent ring-1 ring-worktree-sidebar-ring/25'
                : 'hover:bg-worktree-sidebar-accent/70'
            )}
          >
            <Icon
              className={cn(
                'size-3.5 shrink-0',
                isSelected ? 'text-worktree-sidebar-accent-foreground' : 'text-muted-foreground'
              )}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate font-medium">{entry.title}</span>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-2xs text-muted-foreground">
              <span>{entry.domainLabel}</span>
              <ArrowUpRight className="size-3 shrink-0" aria-hidden />
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** The pages people look for in Settings although they stand in the company window. */
export function PelagoSettingsSidebarDomainFooter(): React.JSX.Element {
  const t = useTranslate()
  const items = [
    {
      id: 'footer-team',
      label: t('pelago.nav.organization', 'Organization'),
      icon: Bot,
      onClick: () => exitSettingsAndRun((s) => s.openZtcDashboardPage('org'))
    },
    {
      id: 'footer-tools',
      label: pelagoGroupName('models-tools', t),
      icon: Layers,
      onClick: () => goToPelagoPlace('tools')
    },
    {
      id: 'footer-disk',
      label: t('ztc.settings.footerDisk', 'Disk Space'),
      icon: HardDrive,
      onClick: openDiskSpace
    }
  ]

  return (
    <div
      data-pelago-settings-domain-footer=""
      className="shrink-0 border-t border-worktree-sidebar-divider px-3 py-2.5"
    >
      <p className="mb-1.5 px-1 text-2xs text-muted-foreground">
        {t('pelago.settings.companyPagesHint', 'Employees, tools and skills have their own pages')}
      </p>
      <div className="flex flex-wrap gap-1">
        {items.map((item) => {
          const Icon = item.icon
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="inline-flex items-center gap-1 rounded-md border border-worktree-sidebar-border bg-worktree-sidebar-accent/50 px-2 py-1 text-2xs font-medium text-worktree-sidebar-foreground outline-none transition-colors hover:bg-worktree-sidebar-accent focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
            >
              <Icon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span>{item.label}</span>
              <ArrowUpRight className="size-2.5 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          )
        })}
      </div>
    </div>
  )
}
