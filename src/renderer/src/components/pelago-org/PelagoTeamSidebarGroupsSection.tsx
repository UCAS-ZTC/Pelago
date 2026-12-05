// Dedicated Departments/Squads channel section inside PelagoTeamOrgSidebar with custom kind badges, triage settings & promote-to-department.
import { Building2, Plus, Settings, SlidersHorizontal, Trash2, Users } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botGroupMemberBots } from '../../../../shared/bots/bot-sidebar-entries'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import { departmentAccentBarClass, groupKindDisplayLabel } from './pelago-org-display'

export function PelagoTeamSidebarGroupsSection({
  standaloneSquads,
  groups,
  bots,
  terms,
  groupMetaById,
  linkedDeptByGroupId,
  activeGroupId,
  canEditMeta,
  offline,
  onOpenGroup,
  onCreateGroup,
  onEditGroup,
  onConfigureMeta,
  onDeleteGroup
}: {
  standaloneSquads: boolean
  groups: readonly BotGroup[]
  bots: readonly Bot[]
  terms: ResolvedPelagoOrgTerminology
  groupMetaById: ReadonlyMap<string, PelagoGroupMetaRecord>
  linkedDeptByGroupId: ReadonlyMap<string, PelagoDepartmentRecord>
  activeGroupId: string | null
  canEditMeta: boolean
  offline?: boolean
  onOpenGroup: (group: BotGroup) => void
  onCreateGroup: () => void
  onEditGroup: (group: BotGroup) => void
  onConfigureMeta?: (group: BotGroup) => void
  onDeleteGroup: (group: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const heading = standaloneSquads
    ? t('ztc.team.sidebar.squadsHeading', 'Special {{squad}}', { squad: terms.squadLabel })
    : t('ztc.team.sidebar.channelsHeading', '{{unit}} & {{squad}}', {
        unit: terms.departmentLabel,
        squad: terms.squadLabel
      })
  const emptyText = standaloneSquads
    ? t('ztc.team.sidebar.noSquads', 'No standalone {{squad}} yet', { squad: terms.squadLabel })
    : t('ztc.team.sidebar.noChannels', 'No {{unit}} or {{squad}} channels yet', {
        unit: terms.departmentLabel,
        squad: terms.squadLabel
      })
  const newLabel = t('ztc.team.sidebar.newSquadNamed', 'New {{squad}}', {
    squad: terms.squadLabel
  })
  const configureMetaLabel = t('ztc.team.sidebar.channelMetaMenu', 'Channel type & leader…')
  const manageMembersLabel = t('bots.groups.manageMembersMenu', 'Manage members…')

  return (
    <div className="flex flex-col gap-1 border-t border-worktree-sidebar-border/80 pt-2">
      <div className="flex items-center justify-between px-1">
        <span className="flex min-w-0 items-center gap-1 text-3xs font-medium tracking-wide text-muted-foreground">
          <Users className="size-3 shrink-0" />
          <span className="truncate">{heading}</span>
        </span>
        {bots.length >= 2 ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                disabled={offline}
                aria-label={newLabel}
                onClick={onCreateGroup}
                className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none transition-colors hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none"
              >
                <Plus className="size-3" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {newLabel}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>
      {groups.length === 0 ? (
        <div className="px-2 py-1 text-3xs text-muted-foreground">{emptyText}</div>
      ) : (
        groups.map((group) => {
          const memberCount = botGroupMemberBots(group, bots).length
          const active = activeGroupId === group.id
          const meta = groupMetaById.get(group.id) ?? null
          const linkedDept = linkedDeptByGroupId.get(group.id) ?? null
          const kindBadge =
            meta?.customKindLabel?.trim() || (meta && meta.kind !== 'squad')
              ? groupKindDisplayLabel(meta, terms, t)
              : linkedDept
                ? terms.departmentLabel
                : null

          return (
            <ContextMenu key={group.id}>
              <ContextMenuTrigger asChild>
                <div
                  className={cn(
                    'group flex items-center gap-1 rounded-md pr-1 transition-colors motion-reduce:transition-none',
                    active
                      ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
                      : 'text-worktree-sidebar-foreground/85 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
                  )}
                >
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => onOpenGroup(group)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-2 py-1.5 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring"
                  >
                    {linkedDept ? (
                      <span
                        aria-hidden
                        className={cn(
                          'size-2 shrink-0 rounded-full',
                          departmentAccentBarClass(linkedDept.accentToken)
                        )}
                      />
                    ) : (
                      <Users className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="min-w-0 flex-1 truncate font-medium">{group.name}</span>
                    {kindBadge ? (
                      <span className="max-w-14 shrink-0 truncate rounded bg-worktree-sidebar-foreground/8 px-1 py-0.5 text-3xs text-muted-foreground">
                        {kindBadge}
                      </span>
                    ) : null}
                    <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                      {memberCount}
                      <span className="sr-only">
                        {` ${t('ztc.team.sidebar.memberCountSr', 'members')}`}
                      </span>
                    </span>
                  </button>
                  {!offline ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() =>
                            canEditMeta && onConfigureMeta
                              ? onConfigureMeta(group)
                              : onEditGroup(group)
                          }
                          aria-label={`${canEditMeta && onConfigureMeta ? configureMetaLabel : manageMembersLabel}: ${group.name}`}
                          className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground outline-none hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring can-hover:hidden can-hover:group-hover:flex can-hover:group-focus-within:flex"
                        >
                          <Settings className="size-3" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {canEditMeta && onConfigureMeta ? configureMetaLabel : manageMembersLabel}
                      </TooltipContent>
                    </Tooltip>
                  ) : null}
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-52">
                {canEditMeta && onConfigureMeta ? (
                  <ContextMenuItem disabled={offline} onSelect={() => onConfigureMeta(group)}>
                    <SlidersHorizontal className="size-3.5" />
                    <span>{configureMetaLabel}</span>
                  </ContextMenuItem>
                ) : null}
                <ContextMenuItem disabled={offline} onSelect={() => onEditGroup(group)}>
                  <Users className="size-3.5" />
                  {manageMembersLabel}
                </ContextMenuItem>
                {canEditMeta && onConfigureMeta && !linkedDept ? (
                  <ContextMenuItem disabled={offline} onSelect={() => onConfigureMeta(group)}>
                    <Building2 className="size-3.5" />
                    {t('ztc.org.channelMeta.promoteBtn', 'Convert to {{unit}}', {
                      unit: terms.departmentLabel
                    })}
                  </ContextMenuItem>
                ) : null}
                <ContextMenuSeparator />
                <ContextMenuItem
                  disabled={offline}
                  variant="destructive"
                  onSelect={() => onDeleteGroup(group)}
                >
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
