// Collapsible 3-tab right-hand context drawer (Team | Memory | Files) for War Room group channels.
import { useId, useMemo, useRef, useState } from 'react'
import { BookOpen, Hash, UserPlus, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { LazyBotGroupMembersDialog } from '@/components/bots/lazy-bot-dialogs'
import { usePelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import { setSharedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup, BotGroupRemoteMember } from '../../../shared/bots/bot-group'
import { remoteMemberKey } from '../../../shared/bots/bot-group-mentions'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { listDepartmentSubtreeBotIds } from '../../../shared/ztc-bots/pelago-department-subtree'
import {
  PelagoDepartmentMemoryTab,
  PelagoDepartmentWorkspaceTab
} from './PelagoDepartmentSecondaryTabs'
import { buildPelagoSidebarRoleSubtitle } from './pelago-sidebar-roster-grouping'

type DrawerTabId = 'dept' | 'memory' | 'workspace'
const TAB_ORDER: readonly DrawerTabId[] = ['dept', 'memory', 'workspace']
const EMPTY_REMOTE_MEMBERS: readonly BotGroupRemoteMember[] = []

export function PelagoDepartmentContextDrawer({
  group,
  roomGroup,
  sameHostBots,
  departments,
  groupMetaList,
  groupMetaLoaded = true,
  hostLabel,
  worktreeId,
  onClose,
  onAfterNavigate
}: {
  group: BotGroup
  roomGroup: BotGroup
  sameHostBots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  groupMetaList: readonly PelagoGroupMetaRecord[]
  groupMetaLoaded?: boolean
  hostLabel: string | null
  worktreeId: string | null
  onClose: () => void
  onAfterNavigate?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const baseId = useId()
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const [activeTab, setActiveTab] = useState<DrawerTabId>('dept')
  const [managing, setManaging] = useState(false)
  const offline = useBotHostOffline(group.hostId)
  const terms = usePelagoOrgTerminology(undefined, group.hostId)

  const linkedDept = useMemo(
    () => departments.find((entry) => entry.linkedGroupId === group.id) ?? null,
    [departments, group.id]
  )
  const groupMeta = useMemo(
    () => groupMetaList.find((entry) => entry.groupId === group.id) ?? null,
    [group.id, groupMetaList]
  )
  const botById = useMemo(() => new Map(sameHostBots.map((bot) => [bot.id, bot])), [sameHostBots])
  const deptSubtreeBotIds = useMemo(
    () =>
      linkedDept?.autoSyncChannel
        ? new Set(listDepartmentSubtreeBotIds(linkedDept, departments, sameHostBots))
        : null,
    [departments, linkedDept, sameHostBots]
  )
  const memberEntries = useMemo(
    () =>
      roomGroup.members.map((member) => ({
        botId: member.botId,
        bot: botById.get(member.botId) ?? null,
        invited: deptSubtreeBotIds !== null && !deptSubtreeBotIds.has(member.botId)
      })),
    [botById, deptSubtreeBotIds, roomGroup.members]
  )
  const remoteMembers = roomGroup.remoteMembers ?? EMPTY_REMOTE_MEMBERS
  const totalCount = roomGroup.members.length + remoteMembers.length

  const replyModeLabel = useMemo(() => {
    const { replyMode } = group
    if (replyMode.kind === 'all') {
      return t('pelago.warroom.replyAll', 'Everyone replies')
    }
    if (replyMode.kind === 'mentions') {
      return t('bots.groups.onlyWhenMentioned', 'Only when mentioned')
    }
    const localLead = botById.get(replyMode.botId)
    if (localLead) {
      return t('pelago.warroom.replyLead', 'Lead: {{name}}', { name: localLead.name })
    }
    const remoteLead = remoteMembers.find(
      (member) => remoteMemberKey(member) === replyMode.botId || member.botId === replyMode.botId
    )
    if (remoteLead) {
      return t('pelago.warroom.replyLead', 'Lead: {{name}}', { name: remoteLead.name })
    }
    return t('pelago.warroom.replyAssigned', 'Assigned responder')
  }, [botById, group, remoteMembers, t])

  const charter = linkedDept?.charter?.trim() || groupMeta?.purpose?.trim() || null

  const jumpTo = (fn: (s: ReturnType<typeof useAppStore.getState>) => void) => {
    navigateFromRail(() => {
      setSharedPelagoHostId(group.hostId)
      const s = useAppStore.getState()
      if (s.activeView === 'settings') {
        s.closeSettingsPage()
      }
      fn(useAppStore.getState())
      onAfterNavigate?.()
    })
  }

  const tabs: { id: DrawerTabId; label: string }[] = [
    { id: 'dept', label: t('pelago.warroom.tabDept', 'Team') },
    { id: 'memory', label: t('pelago.desk.tabMemory', 'Memory') },
    { id: 'workspace', label: t('pelago.warroom.tabArtifacts', 'Files') }
  ]

  const onTabKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (
      event.key !== 'ArrowLeft' &&
      event.key !== 'ArrowRight' &&
      event.key !== 'Home' &&
      event.key !== 'End'
    ) {
      return
    }
    event.preventDefault()
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? TAB_ORDER.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + TAB_ORDER.length) % TAB_ORDER.length
    setActiveTab(TAB_ORDER[nextIndex])
    tabRefs.current[nextIndex]?.focus()
  }

  return (
    <>
      <aside
        data-pelago-department-drawer=""
        aria-label={t('pelago.warroom.drawerAria', 'Channel context')}
        className="flex h-full w-[clamp(18rem,22vw,24rem)] shrink-0 flex-col border-l border-border bg-card text-card-foreground"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <div
            role="tablist"
            aria-label={t('pelago.warroom.tabsAria', 'Channel context sections')}
            className="grid min-w-0 flex-1 grid-cols-3 gap-0.5 rounded-lg bg-muted/60 p-0.5"
          >
            {tabs.map((tab, index) => {
              const selected = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[index] = el
                  }}
                  id={`${baseId}-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={tab.id !== 'workspace' || selected ? `${baseId}-panel-${tab.id}` : undefined}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                  className={cn(
                    'truncate rounded-md px-2 py-1 text-2xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected
                      ? 'bg-card text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={t('pelago.warroom.closeDrawer', 'Close channel context')}
            onClick={onClose}
          >
            <X className="size-3.5" aria-hidden />
          </Button>
        </div>

        <div
          id={`${baseId}-panel-dept`}
          role="tabpanel"
          aria-labelledby={`${baseId}-tab-dept`}
          hidden={activeTab !== 'dept'}
          tabIndex={activeTab === 'dept' ? 0 : -1}
          className={cn(
            'scrollbar-sleek min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            activeTab === 'dept' ? 'flex' : 'hidden'
          )}
        >
            <section className="flex items-start gap-3 rounded-xl border border-border/80 bg-muted/20 p-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-primary">
                  <Hash className="size-4" aria-hidden />
                </span>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="truncate text-sm font-semibold text-foreground">{group.name}</div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant="secondary">
                      <span className="max-w-full truncate">{replyModeLabel}</span>
                    </Badge>
                    {linkedDept ? (
                      <Badge variant="outline">
                        <span className="max-w-full truncate">{linkedDept.name}</span>
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </section>

              <section className="space-y-2">
                <div className="flex items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <BookOpen className="size-3" aria-hidden />
                  <span>{t('pelago.warroom.charterTitle', 'Department Charter')}</span>
                </div>
                <div className="rounded-xl border border-border/80 bg-background/60 p-3 text-xs leading-relaxed text-foreground">
                  {charter ? (
                    <p className="whitespace-pre-wrap break-words">{charter}</p>
                  ) : (
                    <p className="text-2xs text-muted-foreground">
                      {t(
                        'pelago.warroom.noCharter',
                        'No charter recorded yet. Configure responsibilities in Organization.'
                      )}
                    </p>
                  )}
                </div>
              </section>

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
                                  toast.error(
                                    error instanceof Error ? error.message : String(error)
                                  )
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
                          {deptSubtreeBotIds !== null ? (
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
                      onClick={() => setManaging(true)}
                    >
                      <UserPlus className="size-3" aria-hidden />
                      <span>{t('bots.groups.manageMembersMenu', 'Manage members…')}</span>
                    </Button>
                  </div>
                </div>
              </section>
        </div>

        {/* Keep Memory panel mounted across drawer tab switches so unsaved memory/purpose edits are never lost. */}
        <div
          id={`${baseId}-panel-memory`} role="tabpanel" aria-labelledby={`${baseId}-tab-memory`}
          hidden={activeTab !== 'memory'} tabIndex={activeTab === 'memory' ? 0 : -1}
          className={cn(
            'scrollbar-sleek min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
            activeTab === 'memory' ? 'flex' : 'hidden'
          )}
        >
          <PelagoDepartmentMemoryTab group={group} linkedDept={linkedDept} groupMeta={groupMeta} groupMetaLoaded={groupMetaLoaded} offline={offline} onJump={jumpTo} />
        </div>

        {activeTab === 'workspace' ? (
          <div
            id={`${baseId}-panel-workspace`} role="tabpanel" aria-labelledby={`${baseId}-tab-workspace`} tabIndex={0}
            className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <PelagoDepartmentWorkspaceTab
              group={group} roomGroup={roomGroup} sameHostBots={sameHostBots} hostLabel={hostLabel}
              worktreeId={worktreeId} offline={offline} onJump={jumpTo} onAfterNavigate={onAfterNavigate}
            />
          </div>
        ) : null}
      </aside>
      {managing ? <LazyBotGroupMembersDialog group={group} onClose={() => setManaging(false)} /> : null}
    </>
  )
}
