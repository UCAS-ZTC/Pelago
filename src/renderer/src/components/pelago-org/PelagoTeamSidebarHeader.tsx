// Header block for PelagoTeamOrgSidebar: title/count, + menu, 3-mode switcher (Dept | Chief | All), quick nav & search box.
import React from 'react'
import { Bot as BotIcon, Compass, GitBranch, Layers, Search } from 'lucide-react'
import { BotSidebarNewMenu } from '@/components/bots/BotSidebarNewMenu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { TeamSidebarViewMode } from './pelago-team-sidebar-mode'

const SIDEBAR_QUICK_BTN_CLASS =
  'inline-flex items-center gap-1 rounded-md px-2 py-1 text-3xs font-medium text-worktree-sidebar-foreground/80 outline-none transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring motion-reduce:transition-none'

export function PelagoTeamSidebarHeader({
  botCount,
  hasGroups,
  offline,
  terms,
  variant,
  viewMode,
  query,
  newMenuOpen,
  headerAccessory,
  onNewMenuOpenChange,
  onNewBot,
  onImport,
  onNewGroup,
  onViewModeChange,
  onQueryChange,
  onJumpSection
}: {
  botCount: number
  hasGroups: boolean
  offline?: boolean
  terms: ResolvedPelagoOrgTerminology
  variant: 'embedded' | 'sidebar'
  viewMode: TeamSidebarViewMode
  query: string
  newMenuOpen: boolean
  headerAccessory?: React.ReactNode
  onNewMenuOpenChange: (open: boolean) => void
  onNewBot: () => void
  onImport: () => void
  onNewGroup: () => void
  onViewModeChange: (mode: TeamSidebarViewMode) => void
  onQueryChange: (value: string) => void
  onJumpSection: (section: ZtcDashboardSection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const modeOptions: { id: TeamSidebarViewMode; label: string }[] = [
    { id: 'dept', label: terms.departmentLabel },
    { id: 'chief', label: terms.chiefShortLabel },
    { id: 'all', label: t('ztc.team.sidebar.modeAll', 'All') }
  ]
  const searchPlaceholder = t(
    'ztc.team.sidebar.searchPlaceholderNamed',
    'Filter bots, {{unit}}, or {{squad}}…',
    { unit: terms.departmentLabel, squad: terms.squadLabel }
  )

  return (
    <div className="flex flex-col gap-2 border-b border-worktree-sidebar-border px-2.5 pt-2.5 pb-2">
      <div className="flex items-center justify-between gap-1">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-worktree-sidebar-foreground">
          <BotIcon className="size-3.5 shrink-0 text-primary" />
          <span className="truncate">{t('ztc.team.sidebar.title', 'Bot Team')}</span>
          <span className="text-3xs font-normal text-muted-foreground tabular-nums">
            {botCount}
          </span>
        </div>
        <BotSidebarNewMenu
          open={newMenuOpen}
          onOpenChange={onNewMenuOpenChange}
          canCreateGroup={!offline && botCount >= 2}
          onNewBot={onNewBot}
          onImport={onImport}
          onNewGroup={onNewGroup}
        />
      </div>

      {headerAccessory}

      {/* 3-mode segmented switcher: Departments | Executive-only | All */}
      <div
        role="group"
        aria-label={t('ztc.team.sidebar.modeGroupAria', 'Team view mode')}
        className="grid grid-cols-3 gap-0.5 rounded-md border border-worktree-sidebar-border/80 bg-background/50 p-0.5"
      >
        {modeOptions.map((opt) => {
          const active = viewMode === opt.id
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              onClick={() => onViewModeChange(opt.id)}
              className={cn(
                'truncate rounded px-1.5 py-1 text-3xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring motion-reduce:transition-none',
                active
                  ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-worktree-sidebar-foreground'
              )}
            >
              {opt.label}
            </button>
          )
        })}
      </div>

      {variant === 'sidebar' ? (
        <div className="flex flex-wrap items-center gap-0.5">
          <button
            type="button"
            className={SIDEBAR_QUICK_BTN_CLASS}
            onClick={() => onJumpSection('org')}
          >
            <GitBranch className="size-3" />
            <span>{t('ztc.team.sidebar.quickOrg', 'Org')}</span>
          </button>
          <button
            type="button"
            className={SIDEBAR_QUICK_BTN_CLASS}
            onClick={() => onJumpSection('shared')}
          >
            <Layers className="size-3" />
            <span>{t('ztc.team.sidebar.quickShared', 'Shared')}</span>
          </button>
          <button
            type="button"
            className={SIDEBAR_QUICK_BTN_CLASS}
            onClick={() => onJumpSection('guide')}
          >
            <Compass className="size-3" />
            <span>{t('ztc.team.sidebar.quickPlaybooks', 'Playbooks')}</span>
          </button>
        </div>
      ) : null}

      {botCount > 0 || hasGroups ? (
        <div className="flex items-center gap-1.5 rounded-md border border-worktree-sidebar-border/80 bg-background/60 px-2 py-1 focus-within:ring-2 focus-within:ring-worktree-sidebar-ring">
          <Search className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
        </div>
      ) : null}
    </div>
  )
}
