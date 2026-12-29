// Single Bot row inside PelagoTeamOrgSidebar supporting hierarchy indentation, live status dot, active highlight, context menu & hide toggle.
import { useSyncExternalStore } from 'react'
import {
  Bell,
  BellOff,
  Crown,
  Eye,
  EyeOff,
  Pause,
  PauseCircle,
  Play,
  Settings,
  Shield
} from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { readBotItemsNeedingOwner, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import { outsideAgentDisplayName } from '../../../../shared/agent-launch/catalog/tui-agent-display-names'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import type { PyramidTaskBadge } from './PelagoOrgPyramidEmployeePill'
import { deduplicatedBotMeta, usePelagoOrgTerminology } from './pelago-org-display'

export function PelagoTeamOrgNodeRow({
  bot,
  depth,
  active,
  hidden,
  isUnread,
  needsYou: explicitNeedsYou,
  departmentName,
  isDeptHead,
  taskBadge,
  terms: explicitTerms,
  onOpenChat,
  onOpenSettings,
  onToggleHidden
}: {
  bot: Bot
  depth: number
  active: boolean
  hidden: boolean
  isUnread: boolean
  needsYou?: number
  /** Pass null inside a department subtree to avoid repeating the parent department name. */
  departmentName?: string | null
  isDeptHead?: boolean
  taskBadge?: PyramidTaskBadge
  terms?: ResolvedPelagoOrgTerminology
  onOpenChat: () => void
  onOpenSettings: () => void
  onToggleHidden: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(bot.hostId)
  const setWorkspaceUnreadByUser = useAppStore((s) => s.setWorkspaceUnreadByUser)
  const fallbackTerms = usePelagoOrgTerminology(undefined, bot.hostId)
  const terms = explicitTerms ?? fallbackTerms
  const liveNeedsYou = useSyncExternalStore(
    subscribeToBotChanges,
    () => readBotItemsNeedingOwner(bot) ?? 0,
    () => 0
  )
  const needsYou = explicitNeedsYou ?? liveNeedsYou
  const org = normalizeBotOrg(bot)
  const meta = deduplicatedBotMeta(bot, terms, { departmentName })
  const outsideAgent = outsideAgentDisplayName(bot.agent)
  const indentPx = Math.min(depth, 5) * 12
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const unreadActive = isUnread && !offline
  const hasActiveTask = !bot.paused && !offline && (taskBadge?.active ?? 0) > 0
  const hasStalledTask = hasActiveTask && (taskBadge?.stalled ?? 0) > 0

  const togglePause = () => {
    void updateBot(bot, { paused: !bot.paused }).catch((error: unknown) =>
      toast.error(botErrorMessage(error))
    )
  }

  const configureLabel = t('ztc.team.sidebar.configureBot', 'Configure bot')
  const hideLabel = hidden
    ? t('ztc.team.sidebar.unhideBot', 'Show in main team list')
    : t('ztc.team.sidebar.hideActiveBot', 'Hide from sidebar (keep active)')

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={cn(
            'group relative flex items-center gap-1 rounded-md pr-1 transition-colors motion-reduce:transition-none',
            active
              ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
              : 'text-worktree-sidebar-foreground/85 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
          )}
          style={{ paddingLeft: `${indentPx + 6}px` }}
        >
          {depth > 0 ? (
            <span
              aria-hidden
              className="pointer-events-none absolute top-1 bottom-1 w-px bg-worktree-sidebar-border"
              style={{ left: `${indentPx - 1}px` }}
            />
          ) : null}

          <button
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={onOpenChat}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-sm py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
          >
            <span className="relative shrink-0">
              <BotAvatar bot={bot} className="size-5 rounded-md text-2xs" />
              {bot.paused ? (
                <PauseCircle
                  aria-hidden
                  className="absolute -right-1 -bottom-1 size-3 rounded-full bg-worktree-sidebar text-muted-foreground"
                />
              ) : hasStalledTask ? (
                <span
                  aria-hidden
                  className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-destructive ring-2 ring-worktree-sidebar"
                />
              ) : hasActiveTask ? (
                <span
                  aria-hidden
                  className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full bg-status-success ring-2 ring-worktree-sidebar motion-safe:animate-pulse"
                />
              ) : null}
            </span>

            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1">
                {org.role === 'chief' ? (
                  <Crown className="size-3 shrink-0 text-ztc-chart-3" aria-hidden />
                ) : isDeptHead || org.role === 'lead' ? (
                  <Shield className="size-3 shrink-0 text-primary" aria-hidden />
                ) : null}
                <span
                  className={cn(
                    'truncate text-xs',
                    unreadActive ? 'font-semibold text-worktree-sidebar-foreground' : 'font-medium'
                  )}
                >
                  {bot.name}
                </span>
              </span>
              <span className="flex min-w-0 items-center gap-1 text-3xs text-muted-foreground">
                {meta.subtitle ? <span className="min-w-0 truncate">{meta.subtitle}</span> : null}
                {meta.subtitle && outsideAgent ? (
                  <span className="shrink-0" aria-hidden="true">
                    ·
                  </span>
                ) : null}
                {outsideAgent ? (
                  <span
                    className={meta.subtitle ? 'max-w-[70%] min-w-0 truncate' : 'min-w-0 truncate'}
                  >
                    {outsideAgent}
                  </span>
                ) : null}
              </span>
            </span>

            {needsYou > 0 ? (
              <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold text-primary-foreground tabular-nums">
                {needsYou > 99 ? '99+' : needsYou}
                <span className="sr-only">
                  {t('ztc.org.pyramid.needsYouSr', ' items need your attention')}
                </span>
              </span>
            ) : hasStalledTask ? (
              <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-destructive px-1 text-3xs font-semibold text-destructive-foreground tabular-nums">
                {taskBadge!.stalled}
                <span className="sr-only">
                  {t('ztc.org.pyramid.stalledSr', ' active tasks (some without progress)')}
                </span>
              </span>
            ) : unreadActive ? (
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
            ) : null}
          </button>

          <div className="flex shrink-0 items-center gap-0.5 can-hover:hidden can-hover:group-hover:flex can-hover:group-focus-within:flex">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onOpenSettings}
                  aria-label={t('ztc.team.sidebar.configureBotNamed', 'Configure {{name}}', {
                    name: bot.name
                  })}
                  className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
                >
                  <Settings className="size-3" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {configureLabel}
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={onToggleHidden}
                  aria-label={
                    hidden
                      ? t('ztc.team.sidebar.unhideBotNamed', 'Show {{name}} in main team list', {
                          name: bot.name
                        })
                      : t(
                          'ztc.team.sidebar.hideActiveBotNamed',
                          'Hide {{name}} from sidebar while keeping active',
                          { name: bot.name }
                        )
                  }
                  className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
                >
                  {hidden ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {hideLabel}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem onSelect={onOpenSettings}>
          <Settings className="size-3.5" />
          {t('bots.row.settings', 'Bot settings…')}
        </ContextMenuItem>
        <ContextMenuItem disabled={offline} onSelect={togglePause}>
          {bot.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
        </ContextMenuItem>
        <ContextMenuItem
          disabled={offline}
          onSelect={() => setWorkspaceUnreadByUser(workspaceId, !unreadActive, bot.hostId)}
        >
          {unreadActive ? <BellOff className="size-3.5" /> : <Bell className="size-3.5" />}
          {unreadActive
            ? t('bots.row.markRead', 'Mark Read')
            : t('bots.row.markUnread', 'Mark Unread')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onToggleHidden}>
          {hidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
          {hideLabel}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
