// War Room top member strip & editorial empty state for Pelago department/team group channels (Company Desk mode).
import { useMemo, useState } from 'react'
import { ClipboardCheck, Hash, ListTree, Megaphone, Plus, Users } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { LazyBotGroupMembersDialog } from '@/components/bots/lazy-bot-dialogs'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { appendToNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import {
  readNativeChatDraftCache,
  writeNativeChatDraftCache
} from '@/components/native-chat/drafts/native-chat-draft-views'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup, BotGroupRemoteMember } from '../../../shared/bots/bot-group'

export function resolveLatestWarRoomGroups(
  dataGroup: BotGroup | undefined,
  found: BotGroup | undefined,
  placeGroup: BotGroup | undefined
): { group: BotGroup | undefined; manageGroup: BotGroup | undefined } {
  const group = dataGroup && (!found || dataGroup.revision >= found.revision) ? dataGroup : found
  const manageGroup =
    placeGroup && dataGroup && dataGroup.revision > placeGroup.revision
      ? { ...placeGroup, revision: dataGroup.revision, replyMode: dataGroup.replyMode }
      : placeGroup
  return { group, manageGroup }
}
import { useBotLiveStatus } from './PelagoSidebarRosterRows'
import { usePelagoHostDepartments, usePelagoHostGroupMeta } from './pelago-topbar-context'

function useResolvedRoomMembers(group: BotGroup, bots: readonly Bot[]) {
  return useMemo(() => {
    const localBots = bots.filter(
      (bot) =>
        bot.hostId === group.hostId && group.members.some((member) => member.botId === bot.id)
    )
    const remoteMembers = group.remoteMembers ?? []
    const allNames = [...localBots.map((bot) => bot.name), ...remoteMembers.map((m) => m.name)]
    const hasEveryoneNameClash = allNames.some((name) => name.trim().toLowerCase() === 'everyone')
    const totalCount = group.members.length + remoteMembers.length
    const soleName = localBots.length + remoteMembers.length === 1 ? (allNames[0] ?? null) : null
    return { localBots, remoteMembers, totalCount, hasEveryoneNameClash, soleName }
  }, [bots, group.hostId, group.members, group.remoteMembers])
}

function insertInlineRoomMention(draftScopeKey: string, tabId: string, name: string): void {
  const current = readNativeChatDraftCache(draftScopeKey)
  const needsLeadingSpace = current.length > 0 && !/\s$/u.test(current)
  const next = `${current}${needsLeadingSpace ? ' ' : ''}@${name} `
  writeNativeChatDraftCache(draftScopeKey, next)
  requestNativeChatComposerFocus(tabId, { revealDraft: true })
}

function LocalMemberChip({
  bot,
  disabled,
  onMention
}: {
  bot: Bot
  disabled: boolean
  onMention: (name: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const dotStatus = useBotLiveStatus(bot)
  const hint = t('pelago.desk.mentionHint', 'Insert @{{name}} in composer', { name: bot.name })

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={`${hint} (${dotStatus})`}
          onClick={() => onMention(bot.name)}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card pr-2.5 pl-1 text-2xs font-medium text-card-foreground shadow-2xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <BotAvatar bot={bot} className="size-4.5 shrink-0 rounded-full text-3xs" />
          <span className="max-w-56 truncate">{bot.name}</span>
          <span
            data-pelago-status-dot={dotStatus}
            className="size-1.5 shrink-0 rounded-full"
            aria-hidden
          />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}

function RemoteMemberChip({
  member,
  disabled,
  onMention
}: {
  member: BotGroupRemoteMember
  disabled: boolean
  onMention: (name: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const avatarBot = {
    id: member.botId,
    hostId: `runtime:${member.environmentId}` as const,
    name: member.name,
    avatar: member.avatar,
    avatarColor: member.avatarColor,
    avatarOutfit: member.avatarOutfit
  }
  const hint = `${t('pelago.desk.mentionHint', 'Insert @{{name}} in composer', { name: member.name })} · ${member.computer}`

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={hint}
          onClick={() => onMention(member.name)}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border bg-card pr-2.5 pl-1 text-2xs font-medium text-card-foreground shadow-2xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <BotAvatar bot={avatarBot} className="size-4.5 shrink-0 rounded-full text-3xs" />
          <span className="max-w-56 truncate">{member.name}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {hint}
      </TooltipContent>
    </Tooltip>
  )
}

const MAX_COLLAPSED_ROSTER_CHIPS = 12

export function PelagoWarRoomRosterStrip({
  group,
  manageGroup,
  bots,
  tabId,
  draftScopeKey
}: {
  group: BotGroup
  manageGroup: BotGroup
  bots: readonly Bot[]
  tabId: string
  draftScopeKey: string
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(group.hostId)
  const [managing, setManaging] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const { localBots, remoteMembers, totalCount, hasEveryoneNameClash } = useResolvedRoomMembers(
    group,
    bots
  )
  const resolvedCount = localBots.length + remoteMembers.length
  const hasOverflow = resolvedCount > MAX_COLLAPSED_ROSTER_CHIPS
  const visibleLocal =
    expanded || !hasOverflow ? localBots : localBots.slice(0, MAX_COLLAPSED_ROSTER_CHIPS)
  const visibleRemote =
    expanded || !hasOverflow
      ? remoteMembers
      : remoteMembers.slice(0, Math.max(0, MAX_COLLAPSED_ROSTER_CHIPS - visibleLocal.length))
  const hiddenCount = resolvedCount - visibleLocal.length - visibleRemote.length

  const insertMention = (name: string) => {
    if (offline) {
      return
    }
    insertInlineRoomMention(draftScopeKey, tabId, name)
  }

  return (
    <>
      <div
        data-pelago-warroom-strip=""
        role="region"
        aria-label={t('pelago.warroom.rosterAria', 'Channel members')}
        className={`scrollbar-sleek flex shrink-0 flex-wrap items-center gap-1.5 overflow-y-auto border-b border-border bg-chat-pane px-4 py-1.5 ${expanded ? 'max-h-36' : 'max-h-[4.5rem]'}`}
      >
        {visibleLocal.map((bot) => (
          <LocalMemberChip
            key={botRefKey(bot)}
            bot={bot}
            disabled={offline}
            onMention={insertMention}
          />
        ))}
        {visibleRemote.map((member) => (
          <RemoteMemberChip
            key={`${member.environmentId}:${member.botId}`}
            member={member}
            disabled={offline}
            onMention={insertMention}
          />
        ))}
        {hasOverflow ? (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((current) => !current)}
            className="inline-flex h-7 shrink-0 items-center rounded-full border border-border bg-muted/50 px-2.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {expanded
              ? t('pelago.warroom.showLessMembers', 'Show less')
              : t('pelago.warroom.moreMembers', '+{{count}} more', { count: hiddenCount })}
          </button>
        ) : null}
        {totalCount > 1 && !hasEveryoneNameClash ? (
          <button
            type="button"
            disabled={offline}
            aria-label={t('pelago.desk.mentionHint', 'Insert @{{name}} in composer', {
              name: 'everyone'
            })}
            onClick={() => insertMention('everyone')}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border bg-muted/50 px-2.5 text-2xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <Users className="size-3 text-muted-foreground" aria-hidden />
            <span>@everyone</span>
          </button>
        ) : null}
        <button
          type="button"
          disabled={offline}
          onClick={() => setManaging(true)}
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-dashed border-border px-2.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        >
          <Plus className="size-3" aria-hidden />
          <span>{t('pelago.warroom.addMember', 'Members')}</span>
        </button>
      </div>
      {managing ? (
        <LazyBotGroupMembersDialog group={manageGroup} onClose={() => setManaging(false)} />
      ) : null}
    </>
  )
}

export function PelagoWarRoomEmptyState({
  group,
  manageGroup,
  roomTitle,
  bots,
  tabId,
  draftScopeKey
}: {
  group: BotGroup
  manageGroup: BotGroup
  roomTitle?: string
  bots: readonly Bot[]
  tabId: string
  draftScopeKey: string
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(group.hostId)
  const [managing, setManaging] = useState(false)
  const departments = usePelagoHostDepartments(group.hostId)
  const groupMetaList = usePelagoHostGroupMeta(group.hostId)
  const { totalCount, hasEveryoneNameClash, soleName } = useResolvedRoomMembers(group, bots)

  const linkedDept = useMemo(
    () => departments.find((entry) => entry.linkedGroupId === group.id) ?? null,
    [departments, group.id]
  )
  const groupMeta = useMemo(
    () => groupMetaList.find((entry) => entry.groupId === group.id) ?? null,
    [group.id, groupMetaList]
  )
  const charter =
    linkedDept?.charter?.trim() ||
    groupMeta?.purpose?.trim() ||
    t(
      'bots.groups.startAConversationWithThisGroupMentionBots',
      'Start a conversation with this group. Mention bots with @Name or @everyone.'
    )

  const formatStarterPrompt = (raw: string): string => {
    if (totalCount === 1 && soleName && !hasEveryoneNameClash) {
      return raw.replace(/^@everyone\b/u, `@${soleName}`)
    }
    if (hasEveryoneNameClash) {
      return raw.replace(/^@everyone\s*/u, '')
    }
    return raw
  }

  const insertStarter = (rawPrompt: string) => {
    if (offline || totalCount === 0) {
      return
    }
    const text = formatStarterPrompt(rawPrompt)
    appendToNativeChatComposerDraft(draftScopeKey, { text }, undefined, undefined, true)
    requestNativeChatComposerFocus(tabId, { revealDraft: true })
  }

  const starters = [
    {
      id: 'align',
      icon: <Megaphone className="size-4 text-primary" aria-hidden />,
      title: t('pelago.warroom.starter.alignTitle', 'Align the room'),
      description: t(
        'pelago.warroom.starter.alignDesc',
        'Broadcast a goal and align every teammate on priorities.'
      ),
      prompt: t(
        'pelago.warroom.starter.alignPrompt',
        '@everyone Let us align on our next objective, key constraints, and what each person owns: '
      )
    },
    {
      id: 'split',
      icon: <ListTree className="size-4 text-primary" aria-hidden />,
      title: t('pelago.warroom.starter.splitTitle', 'Split parallel work'),
      description: t(
        'pelago.warroom.starter.splitDesc',
        'Divide deliverables by specialty and flag dependencies.'
      ),
      prompt: t(
        'pelago.warroom.starter.splitPrompt',
        '@everyone Break down the task below into parallel workstreams by role and highlight any handoff dependencies: '
      )
    },
    {
      id: 'roundup',
      icon: <ClipboardCheck className="size-4 text-primary" aria-hidden />,
      title: t('pelago.warroom.starter.roundupTitle', 'Status round-up'),
      description: t(
        'pelago.warroom.starter.roundupDesc',
        'Collect concise updates, results, and blockers.'
      ),
      prompt: t(
        'pelago.warroom.starter.roundupPrompt',
        '@everyone Please share a brief update covering completed progress, current blockers, and next concrete step.'
      )
    }
  ]

  return (
    <div
      data-pelago-warroom-empty=""
      className="@container mx-auto flex w-full max-w-[min(56rem,100%)] flex-col gap-5 px-3 py-10 sm:px-4"
    >
      <div className="flex items-start gap-4">
        <div className="flex size-13 shrink-0 items-center justify-center rounded-2xl border border-border bg-card text-primary shadow-xs">
          <Hash className="size-6" aria-hidden />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <h2 className="truncate text-xl font-semibold tracking-tight text-chat-foreground-strong">
              {roomTitle || group.name}
            </h2>
            <Badge variant="secondary">
              {t('pelago.warroom.memberCount', '{{count}} members', { count: totalCount })}
            </Badge>
            {linkedDept ? (
              <Badge variant="outline">
                <span className="max-w-64 truncate">{linkedDept.name}</span>
              </Badge>
            ) : null}
          </div>
          <p className="line-clamp-3 text-xs leading-relaxed text-chat-foreground-faint">
            {charter}
          </p>
        </div>
      </div>

      {totalCount === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">
            {t(
              'pelago.warroom.emptyMembersHint',
              'Add AI employees to this channel to start multi-agent collaboration.'
            )}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={offline}
            onClick={() => setManaging(true)}
          >
            <Plus className="size-3.5" aria-hidden />
            <span>{t('pelago.warroom.addMember', 'Members')}</span>
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 @md:grid-cols-3">
          {starters.map((card) => (
            <button
              key={card.id}
              type="button"
              disabled={offline}
              onClick={() => insertStarter(card.prompt)}
              className="flex flex-col items-start gap-2 rounded-xl border border-border bg-card p-3.5 text-left text-card-foreground shadow-2xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span className="inline-flex size-7 items-center justify-center rounded-lg border border-border bg-background/70">
                {card.icon}
              </span>
              <span className="text-xs font-semibold text-foreground">{card.title}</span>
              <span className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                {card.description}
              </span>
            </button>
          ))}
        </div>
      )}

      {managing ? (
        <LazyBotGroupMembersDialog group={manageGroup} onClose={() => setManaging(false)} />
      ) : null}
    </div>
  )
}
