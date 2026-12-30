// Rich 2-line / 64px-rail employee roster rows and department group headers for PelagoCompanySidebar.
import { useState } from 'react'
import { Crown, MoreHorizontal, Pause, Play, Plus, SlidersHorizontal, Trash2 } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useWorktreeActivityStatus } from '@/components/sidebar/workspace-card/activity/use-worktree-activity-status'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../shared/bot-types'
import { foldBotStatus, type BotRowStatus } from '../../../shared/bots/bot-row-status'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { SidebarShortcutKbd } from './PelagoCompanySidebarWorkingSection'
import { buildPelagoSidebarRoleSubtitle } from './pelago-sidebar-roster-grouping'

export {
  buildPelagoSidebarRoleSubtitle,
  groupPelagoRosterBots,
  type PelagoRosterGroup
} from './pelago-sidebar-roster-grouping'

export function useBotLiveStatus(bot: Bot): BotRowStatus {
  const workspaceKey = bot.folderWorkspaceId ? folderWorkspaceKey(bot.folderWorkspaceId) : ''
  const raw = useWorktreeActivityStatus(workspaceKey)
  return foldBotStatus(raw, bot.paused)
}

export function PelagoSidebarRosterGroupHeader({
  groupId,
  label,
  isEmpty = false,
  onAddEmployee
}: {
  groupId: string
  label: string
  isEmpty?: boolean
  onAddEmployee?: (deptId: string, deptName: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const deptId = groupId.startsWith('dept:id:') ? groupId.slice('dept:id:'.length) : null
  const addLabel = t('pelago.dept.newEmployeeTooltip', 'Create employee in {{dept}}', {
    dept: label
  })
  return (
    <div className="flex flex-col gap-0.5">
      <div className="group/dept flex items-center justify-between px-2 pb-0.5 text-3xs font-medium text-sidebar-foreground/70">
        <span className="truncate">{label}</span>
        {!isEmpty && deptId && onAddEmployee ? (
          <button
            type="button"
            aria-label={addLabel}
            title={addLabel}
            onClick={() => onAddEmployee(deptId, label)}
            className="rounded p-0.5 opacity-0 transition-opacity group-hover/dept:opacity-100 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Plus className="size-3" aria-hidden />
          </button>
        ) : null}
      </div>
      {isEmpty && deptId && onAddEmployee ? (
        <button
          type="button"
          data-pelago-empty-dept-add={deptId}
          aria-label={addLabel}
          onClick={() => onAddEmployee(deptId, label)}
          className="mx-0.5 flex items-center gap-1.5 rounded-lg border border-dashed border-sidebar-border/80 px-2 py-1 text-left text-3xs text-sidebar-foreground/70 transition-colors hover:border-primary/45 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Plus className="size-3 shrink-0" aria-hidden />
          <span className="truncate">{t('pelago.dept.emptyAddEmployee', 'Create employee')}</span>
        </button>
      ) : null}
    </div>
  )
}

export function PelagoSidebarBotRow({
  bot,
  terms,
  isActive,
  needsYouCount,
  isUnread,
  shortcutBadge,
  onOpen,
  onInspect,
  onTogglePause,
  onDelete
}: {
  bot: Bot
  terms: ResolvedPelagoOrgTerminology
  isActive: boolean
  needsYouCount: number
  isUnread: boolean
  shortcutBadge?: number
  onOpen: () => void
  onInspect?: () => void
  onTogglePause?: () => void
  onDelete?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const status = useBotLiveStatus(bot)
  const isChief = normalizeBotOrg(bot).role === 'chief'
  const subtitle = buildPelagoSidebarRoleSubtitle(bot, terms)
  const hasMenu = Boolean(onInspect || onTogglePause || onDelete)
  const manageLabel = t('pelago.sidebar.manageEmployeeAria', 'Manage {{name}}', { name: bot.name })

  const rowButton = (
    <button
      type="button"
      data-pelago-employee-row={bot.id}
      aria-current={isActive ? 'page' : undefined}
      onClick={onOpen}
      className={cn(
        'group flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        hasMenu && 'group-hover/row:pr-7 group-focus-within/row:pr-7',
        menuOpen && 'pr-7',
        isActive
          ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-2xs ring-1 ring-border/80'
          : 'text-sidebar-foreground hover:bg-sidebar-accent/60'
      )}
    >
      <span className="relative shrink-0">
        <BotAvatar bot={bot} className="size-7 rounded-lg text-xs" />
        <span
          aria-hidden
          data-pelago-status-dot={status}
          className={cn(
            'absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-[1.5px]',
            isActive ? 'ring-sidebar-accent' : 'ring-sidebar',
            status === 'working' && 'animate-pulse motion-reduce:animate-none'
          )}
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 flex-1 truncate text-xs leading-tight font-medium">
            {bot.name}
          </span>
          {isChief ? <Crown className="size-3 shrink-0 text-primary" aria-hidden /> : null}
          <SidebarShortcutKbd index={shortcutBadge} />
          {isUnread && !isActive ? (
            <span className="size-1.5 shrink-0 rounded-full bg-primary">
              <span className="sr-only">{` ${t('pelago.sidebar.unreadSr', 'new message')}`}</span>
            </span>
          ) : null}
          {needsYouCount > 0 ? (
            <span className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 font-mono text-3xs font-semibold text-primary-foreground tabular-nums">
              {needsYouCount}
              <span className="sr-only">
                {` ${t('pelago.sidebar.needsAttentionSr', 'needs attention')}`}
              </span>
            </span>
          ) : null}
        </span>
        {subtitle ? (
          <span
            className={cn(
              'truncate text-3xs leading-tight',
              isActive ? 'text-sidebar-accent-foreground/90' : 'text-sidebar-foreground/75'
            )}
          >
            {subtitle}
          </span>
        ) : null}
      </span>
    </button>
  )

  if (!hasMenu) {
    return rowButton
  }

  return (
    <div
      className="group/row relative flex items-center"
      onContextMenu={(event) => {
        event.preventDefault()
        setMenuOpen(true)
      }}
    >
      {rowButton}
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={manageLabel}
            title={manageLabel}
            data-pelago-employee-menu={bot.id}
            className={cn(
              'absolute right-1.5 flex size-6 items-center justify-center rounded-md text-sidebar-foreground/75 transition-opacity hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
              menuOpen ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100'
            )}
          >
            <MoreHorizontal className="size-3.5" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="right">
          {onInspect ? (
            <DropdownMenuItem onSelect={onInspect}>
              <SlidersHorizontal className="size-3.5" aria-hidden />
              <span>{t('pelago.sidebar.manageEmployee', 'Manage profile & avatar…')}</span>
            </DropdownMenuItem>
          ) : null}
          {onTogglePause ? (
            <DropdownMenuItem onSelect={onTogglePause}>
              {bot.paused ? (
                <Play className="size-3.5" aria-hidden />
              ) : (
                <Pause className="size-3.5" aria-hidden />
              )}
              <span>
                {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
              </span>
            </DropdownMenuItem>
          ) : null}
          {onDelete ? (
            <>
              {onInspect || onTogglePause ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 className="size-3.5" aria-hidden />
                <span>{t('pelago.sidebar.deleteEmployee', 'Delete employee…')}</span>
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

export function PelagoSidebarRailBotButton({
  bot,
  terms,
  isActive,
  needsYouCount,
  isUnread,
  onOpen
}: {
  bot: Bot
  terms: ResolvedPelagoOrgTerminology
  isActive: boolean
  needsYouCount: number
  isUnread: boolean
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const status = useBotLiveStatus(bot)
  const subtitle = buildPelagoSidebarRoleSubtitle(bot, terms)
  const baseLabel = subtitle ? `${bot.name} · ${subtitle}` : bot.name
  const ariaLabel = [
    baseLabel,
    ...(isUnread && !isActive ? [t('pelago.sidebar.unreadSr', 'new message')] : []),
    ...(needsYouCount > 0
      ? [`${needsYouCount} ${t('pelago.sidebar.needsAttentionSr', 'needs attention')}`]
      : [])
  ].join(' · ')

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-pelago-employee-row={bot.id}
          aria-label={ariaLabel}
          aria-current={isActive ? 'page' : undefined}
          onClick={onOpen}
          className={cn(
            'relative flex size-10 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring',
            isActive
              ? 'bg-sidebar-accent shadow-2xs ring-2 ring-primary/70'
              : 'hover:bg-sidebar-accent/70'
          )}
        >
          <BotAvatar bot={bot} className="size-8 rounded-lg text-xs" />
          <span
            aria-hidden
            data-pelago-status-dot={status}
            className={cn(
              'absolute right-0.5 bottom-0.5 size-2 rounded-full ring-[1.5px]',
              isActive ? 'ring-sidebar-accent' : 'ring-sidebar',
              status === 'working' && 'animate-pulse motion-reduce:animate-none'
            )}
          />
          {needsYouCount > 0 ? (
            <span
              aria-hidden
              className="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 font-mono text-3xs font-semibold text-primary-foreground tabular-nums"
            >
              {needsYouCount}
            </span>
          ) : null}
          {isUnread && !isActive ? (
            <span
              aria-hidden
              className={cn(
                'absolute top-0.5 size-1.5 rounded-full bg-primary',
                needsYouCount > 0 ? 'left-0.5' : 'right-0.5'
              )}
            />
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8}>
        {baseLabel}
      </TooltipContent>
    </Tooltip>
  )
}
