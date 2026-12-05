// Dedicated Groups section inside PelagoTeamOrgSidebar listing host bot group chats, member management, and deletion.
import { Plus, Settings, Trash2, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'

export function PelagoTeamSidebarGroupsSection({
  groups,
  bots,
  activeGroupId,
  onOpenGroup,
  onCreateGroup,
  onEditGroup,
  onDeleteGroup
}: {
  groups: readonly BotGroup[]
  bots: readonly Bot[]
  activeGroupId: string | null
  onOpenGroup: (group: BotGroup) => void
  onCreateGroup: () => void
  onEditGroup: (group: BotGroup) => void
  onDeleteGroup: (group: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex flex-col gap-1 border-t border-worktree-sidebar-border/80 pt-2">
      <div className="flex items-center justify-between px-1">
        <span className="flex items-center gap-1 text-3xs font-medium tracking-wide text-muted-foreground uppercase">
          <Users className="size-3" />
          <span>{t('ztc.team.sidebar.groupsHeading', 'Groups')}</span>
        </span>
        {bots.length >= 2 ? (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t('ztc.team.sidebar.newGroup', 'New group chat')}
            title={t('ztc.team.sidebar.newGroup', 'New group chat')}
            onClick={onCreateGroup}
          >
            <Plus className="size-3" />
          </Button>
        ) : null}
      </div>
      {groups.length === 0 ? (
        <div className="px-2 py-1 text-3xs text-muted-foreground">
          {t('ztc.team.sidebar.noGroups', 'No group chats yet')}
        </div>
      ) : (
        groups.map((group) => {
          const memberCount = botGroupMemberBots(group, bots).length
          const active = activeGroupId === group.id
          return (
            <ContextMenu key={group.id}>
              <ContextMenuTrigger asChild>
                <div
                  className={cn(
                    'group flex items-center gap-1 rounded-md pr-1 transition-colors',
                    active
                      ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
                      : 'text-worktree-sidebar-foreground/80 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
                  )}
                >
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onOpenGroup(group)}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
                  >
                    <Users className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate font-medium">{group.name}</span>
                    <span className="text-3xs text-muted-foreground tabular-nums">
                      {memberCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditGroup(group)}
                    title={t('bots.groups.manageMembersMenu', 'Manage members…')}
                    aria-label={t('bots.groups.manageMembersMenu', 'Manage members…')}
                    className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring can-hover:hidden can-hover:group-hover:flex can-hover:group-focus-within:flex"
                  >
                    <Settings className="size-3" />
                  </button>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-48">
                <ContextMenuItem onSelect={() => onEditGroup(group)}>
                  <Users className="size-3.5" />
                  {t('bots.groups.manageMembersMenu', 'Manage members…')}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive" onSelect={() => onDeleteGroup(group)}>
                  <Trash2 className="size-3.5" />
                  {t('bots.groups.deleteGroupMenu', 'Delete group…')}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          )
        })
      )}
    </div>
  )
}
