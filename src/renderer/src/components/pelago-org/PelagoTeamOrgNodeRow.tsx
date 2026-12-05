// Single Bot row inside PelagoTeamOrgSidebar supporting Org-Tree indentation, active highlight, context menu, config sheet, and hide-active toggle.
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
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import { readBotItemsNeedingOwner } from '@/lib/bot-catalog-snapshot'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { deduplicatedBotMeta, usePelagoOrgTerminology } from './pelago-org-display'

export function PelagoTeamOrgNodeRow({
  bot,
  depth,
  active,
  hidden,
  isUnread,
  onOpenChat,
  onOpenSettings,
  onToggleHidden
}: {
  bot: Bot
  depth: number
  active: boolean
  hidden: boolean
  isUnread: boolean
  onOpenChat: () => void
  onOpenSettings: () => void
  onToggleHidden: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(bot.hostId)
  const setWorkspaceUnreadByUser = useAppStore((s) => s.setWorkspaceUnreadByUser)
  const org = normalizeBotOrg(bot)
  const terms = usePelagoOrgTerminology(undefined, bot.hostId)
  const meta = deduplicatedBotMeta(bot, terms)
  const needsYou = readBotItemsNeedingOwner(bot) ?? 0
  const indentPx = Math.min(depth, 4) * 14
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const unreadActive = isUnread && !offline

  const togglePause = () => {
    void updateBot(bot, { paused: !bot.paused }).catch((error: unknown) =>
      toast.error(botErrorMessage(error))
    )
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          className={cn(
            'group relative flex items-center gap-1 rounded-md pr-1 transition-colors',
            active
              ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
              : 'text-worktree-sidebar-foreground/80 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
          )}
          style={{ paddingLeft: `${indentPx + 6}px` }}
        >
          {depth > 0 ? (
            <span
              aria-hidden
              className="pointer-events-none absolute top-1 bottom-1 w-px bg-worktree-sidebar-border"
              style={{ left: `${indentPx - 2}px` }}
            />
          ) : null}

          <button
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={onOpenChat}
            className="flex min-w-0 flex-1 items-center gap-2 rounded-sm py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
          >
            <span className="relative shrink-0">
              <BotAvatar bot={bot} className="size-5 rounded-md text-2xs" />
              {bot.paused ? (
                <PauseCircle
                  aria-hidden
                  className="absolute -right-1 -bottom-1 size-3 rounded-full bg-worktree-sidebar text-muted-foreground"
                />
              ) : null}
            </span>

            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1">
                {org.role === 'chief' ? (
                  <Crown className="size-3 shrink-0 text-primary" aria-hidden />
                ) : org.role === 'lead' ? (
                  <Shield className="size-3 shrink-0 text-muted-foreground" aria-hidden />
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
              {meta.subtitle ? (
                <span className="block truncate text-3xs text-muted-foreground">
                  {meta.subtitle}
                </span>
              ) : null}
            </span>

            {needsYou > 0 ? (
              <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-3xs font-semibold text-primary-foreground">
                {needsYou > 99 ? '99+' : needsYou}
              </span>
            ) : unreadActive ? (
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-primary" />
            ) : null}
          </button>

          <div className="flex shrink-0 items-center gap-0.5 can-hover:hidden can-hover:group-hover:flex can-hover:group-focus-within:flex">
            <button
              type="button"
              onClick={onOpenSettings}
              title={t('ztc.team.sidebar.configureBot', 'Configure bot')}
              aria-label={t('ztc.team.sidebar.configureBotNamed', 'Configure {{name}}', {
                name: bot.name
              })}
              className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
            >
              <Settings className="size-3" />
            </button>
            <button
              type="button"
              onClick={onToggleHidden}
              title={
                hidden
                  ? t('ztc.team.sidebar.unhideBot', 'Show in main team list')
                  : t('ztc.team.sidebar.hideActiveBot', 'Hide from sidebar (keep active)')
              }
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
              className="flex size-5 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
            >
              {hidden ? <Eye className="size-3" /> : <EyeOff className="size-3" />}
            </button>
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
          {hidden
            ? t('ztc.team.sidebar.unhideBot', 'Show in main team list')
            : t('ztc.team.sidebar.hideActiveBot', 'Hide from sidebar (keep active)')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
