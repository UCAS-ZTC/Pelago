// Channel members list & Manage Members action for PelagoDepartmentContextDrawer.
import { UserPlus, Users } from 'lucide-react'
import { toast } from 'sonner'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroupRemoteMember } from '../../../shared/bots/bot-group'
import type { ResolvedPelagoOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import { buildPelagoSidebarRoleSubtitle } from './pelago-sidebar-roster-grouping'

export type PelagoDepartmentMemberEntry = {
  botId: string
  bot: Bot | null
  invited: boolean
}

export function PelagoDepartmentMembersSection({
  memberEntries,
  remoteMembers,
  totalCount,
  hasDeptSubtreeSync,
  terms,
  offline,
  onManageMembers,
  onAfterNavigate
}: {
  memberEntries: readonly PelagoDepartmentMemberEntry[]
  remoteMembers: readonly BotGroupRemoteMember[]
  totalCount: number
  hasDeptSubtreeSync: boolean
  terms: ResolvedPelagoOrgTerminology
  offline: boolean
  onManageMembers: () => void
  onAfterNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Users className="size-3" aria-hidden />
          <span>{t('pelago.warroom.membersTitle', 'Channel Members')}</span>
        </span>
        <span className="tabular-nums">{totalCount}</span>
      </div>
      <div className="space-y-1.5 rounded-xl border border-border/80 bg-background/60 p-2.5">
        {totalCount === 0 ? (
          <p className="px-1 py-1 text-2xs text-muted-foreground">
            {t('bots.groups.panel.noMembers', 'No bots in this group')}
          </p>
        ) : (
          <>
            {memberEntries.map(({ botId, bot, invited }) =>
              bot ? (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => {
                    void openBotHomeTab(bot)
                      .then((opened) => {
                        if (opened) {
                          onAfterNavigate?.()
                        }
                      })
                      .catch((error: unknown) =>
                        toast.error(error instanceof Error ? error.message : String(error))
                      )
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <BotAvatar bot={bot} className="size-6 shrink-0 rounded-lg text-2xs" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {bot.name}
                    </span>
                    <span className="block truncate text-3xs text-muted-foreground">
                      {buildPelagoSidebarRoleSubtitle(bot, terms)}
                    </span>
                  </span>
                  {invited ? (
                    <Badge variant="outline" className="shrink-0">
                      {t('pelago.warroom.invitedCollaborator', 'Invited')}
                    </Badge>
                  ) : null}
                  {bot.paused ? (
                    <Badge variant="outline" className="shrink-0">
                      {t('pelago.desk.paused', 'Paused')}
                    </Badge>
                  ) : null}
                </button>
              ) : (
                <div
                  key={botId}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-2xs text-muted-foreground"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-muted text-3xs">
                    ?
                  </span>
                  <span className="truncate">
                    {t('pelago.warroom.unavailableMember', 'Unavailable employee')}
                  </span>
                </div>
              )
            )}
            {remoteMembers.map((member) => (
              <div
                key={`${member.environmentId}:${member.botId}`}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5"
              >
                <BotAvatar
                  bot={{
                    id: member.botId,
                    hostId: `runtime:${member.environmentId}`,
                    name: member.name,
                    avatar: member.avatar,
                    avatarColor: member.avatarColor,
                    avatarOutfit: member.avatarOutfit
                  }}
                  className="size-6 shrink-0 rounded-lg text-2xs"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-foreground">
                    {member.name}
                  </span>
                  <span className="block truncate text-3xs text-muted-foreground">
                    {member.computer}
                  </span>
                </span>
                {hasDeptSubtreeSync ? (
                  <Badge variant="outline" className="shrink-0">
                    {t('pelago.warroom.invitedCollaborator', 'Invited')}
                  </Badge>
                ) : null}
              </div>
            ))}
          </>
        )}
        <div className="pt-1">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={offline}
            onClick={onManageMembers}
          >
            <UserPlus className="size-3" aria-hidden />
            <span>{t('bots.groups.manageMembersMenu', 'Manage members…')}</span>
          </Button>
        </div>
      </div>
    </section>
  )
}
