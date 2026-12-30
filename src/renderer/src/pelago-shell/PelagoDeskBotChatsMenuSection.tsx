// Active chats and default-collapsed "Finished tasks (N)" group inside PelagoDeskSessionPill's dropdown.
import { useId, useMemo, useState } from 'react'
import {
  Check,
  CheckCircle2,
  ChevronRight,
  FileText,
  Home,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  ShieldOff,
  Terminal
} from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu'
import { openBotSession } from '@/components/bots/bot-session-open'
import { useBotNewChatLaunch } from '@/components/bots/use-bot-new-chat-launch'
import { indexChatsBySessionId } from '@/components/bots/use-finished-task-chats'
import { useRevokeToolPermissions } from '@/components/native-chat/pane/actions/use-revoke-tool-permissions'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../shared/bots/bot-chat-tree'
import {
  partitionFinishedTaskChats,
  shouldFoldFinishedTaskChat,
  type FinishedTaskFoldContext
} from '../../../shared/bots/bot-finished-task-chats'
import {
  partitionRoutineRunChats,
  shouldFoldRoutineRunChat
} from '../../../shared/bots/bot-routine-run-chats'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'

/** Counts tabs visible in the desk strip (excluding folded finished-task tabs). */
export function countPelagoDeskVisibleTabs(
  tabs: readonly Tab[] | undefined,
  chats: readonly BotChatTreeChat[],
  foldCtx: FinishedTaskFoldContext
): number {
  const allTabs = tabs ?? []
  if (chats.length === 0) {
    return allTabs.length
  }
  const chatBySessionId = indexChatsBySessionId(chats)
  let visible = 0
  for (const tab of allTabs) {
    if (tab.contentType !== 'agent-session' || tab.isPinned) {
      visible += 1
      continue
    }
    const chat = chatBySessionId.get(tab.entityId)
    if (
      !chat ||
      (!shouldFoldFinishedTaskChat({ ...chat, isPinned: tab.isPinned }, foldCtx) &&
        !shouldFoldRoutineRunChat({ ...chat, isPinned: tab.isPinned }, foldCtx))
    ) {
      visible += 1
    }
  }
  return visible
}

export function PelagoDeskBotSessionActions({
  bot,
  groupId,
  activeSession
}: {
  bot: Bot
  groupId: string | undefined
  activeSession: { sessionId: string; agent: string; executionHostId?: ExecutionHostId } | null
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(bot.hostId)
  const { newHomeChat, startSideChat } = useBotNewChatLaunch(bot)
  const openNewTerminal = useAppStore((s) => s.openNewTerminalTabInActiveWorkspace)
  const openNewMarkdown = useAppStore((s) => s.openNewMarkdownInActiveWorkspace)
  const revokePermissions = useRevokeToolPermissions(
    activeSession?.sessionId ?? '',
    activeSession?.executionHostId,
    activeSession?.agent
  )

  return (
    <>
      <DropdownMenuLabel>
        {t('pelago.desk.sessionMenuLabel', 'Desk conversations')}
      </DropdownMenuLabel>
      <DropdownMenuItem disabled={offline} onSelect={() => void newHomeChat()}>
        <MessageSquarePlus className="size-3.5" aria-hidden />
        <span>{t('bots.newHomeChat.action', 'New Home Chat')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={offline} onSelect={() => startSideChat(bot.agent)}>
        <Plus className="size-3.5" aria-hidden />
        <span>{t('pelago.desk.newSideChat', 'New side chat')}</span>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={offline || !groupId}
        onSelect={() => {
          if (!groupId) {
            return
          }
          void openNewTerminal(groupId).catch((err: unknown) =>
            toast.error(err instanceof Error ? err.message : String(err))
          )
        }}
      >
        <Terminal className="size-3.5" aria-hidden />
        <span>{t('pelago.desk.openTerminal', 'Open terminal')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={offline || !groupId}
        onSelect={() => {
          if (!groupId) {
            return
          }
          void openNewMarkdown(groupId).catch((err: unknown) =>
            toast.error(err instanceof Error ? err.message : String(err))
          )
        }}
      >
        <FileText className="size-3.5" aria-hidden />
        <span>{t('pelago.desk.newNote', 'New Markdown note')}</span>
      </DropdownMenuItem>
      {activeSession && revokePermissions.supported ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={offline || revokePermissions.pending}
            onSelect={() => void revokePermissions.revoke()}
          >
            <ShieldOff className="size-3.5" aria-hidden />
            <span>
              {t('components.native-chat.revokeToolPermissions', 'Revoke Tool Permissions')}
            </span>
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  )
}

export function PelagoDeskBotChatsMenuSection({
  bot,
  chats,
  foldCtx,
  activeSessionId,
  showFinished,
  onToggleFinished
}: {
  bot: Bot
  chats: readonly BotChatTreeChat[]
  foldCtx: FinishedTaskFoldContext
  activeSessionId: string | null
  showFinished: boolean
  onToggleFinished: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const finishedListId = useId()
  const [openRoutineKeys, setOpenRoutineKeys] = useState<ReadonlySet<string>>(() => new Set())
  const openChats = useMemo(() => chats.filter((chat) => !chat.closed), [chats])
  const { active: nonFinishedChats, finishedTasks } = useMemo(
    () => partitionFinishedTaskChats(openChats, (chat) => chat, foldCtx),
    [openChats, foldCtx]
  )
  const { active: activeChats, routineGroups } = useMemo(
    () => partitionRoutineRunChats(nonFinishedChats, (chat) => chat, foldCtx),
    [nonFinishedChats, foldCtx]
  )

  if (activeChats.length <= 1 && finishedTasks.length === 0 && routineGroups.length === 0) {
    return null
  }

  const toggleRoutineGroup = (taskKey: string): void => {
    setOpenRoutineKeys((prev) => {
      const next = new Set(prev)
      if (next.has(taskKey)) {
        next.delete(taskKey)
      } else {
        next.add(taskKey)
      }
      return next
    })
  }

  const finishedLabel = t('bots.chats.finishedTasksGroup', 'Finished tasks ({{count}})', {
    count: finishedTasks.length
  })

  const openChat = (chat: BotChatTreeChat): void => {
    if (chat.origin === 'home') {
      void openBotHomeTab(bot)
      return
    }
    openBotSession(bot, chat.chatId)
  }

  const isCurrent = (chat: BotChatTreeChat): boolean =>
    Boolean(
      activeSessionId &&
        (chat.chatId === activeSessionId || chat.liveSessionId === activeSessionId)
    )

  return (
    <>
      {activeChats.length > 0 ? (
        <>
          <DropdownMenuLabel>
            {t('pelago.desk.openChatsLabel', 'Active chats')}
          </DropdownMenuLabel>
          <div className="scrollbar-sleek max-h-48 overflow-y-auto">
            {activeChats.map((chat) => {
              const title =
                chat.origin === 'home'
                  ? t('bots.chats.home', 'Home Chat')
                  : chat.title || t('bots.chats.untitled', 'New chat')
              const current = isCurrent(chat)
              return (
                <DropdownMenuItem
                  key={chat.chatId}
                  data-pelago-desk-chat-item={chat.chatId}
                  aria-current={current ? 'true' : undefined}
                  onSelect={() => openChat(chat)}
                >
                  {chat.origin === 'home' ? (
                    <Home className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  ) : (
                    <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className={cn('min-w-0 flex-1 truncate', current && 'font-semibold')}>
                    {title}
                  </span>
                  {current ? (
                    <Check className="size-3.5 shrink-0 text-primary" aria-hidden />
                  ) : null}
                </DropdownMenuItem>
              )
            })}
          </div>
        </>
      ) : null}
      {finishedTasks.length > 0 ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-pelago-desk-finished-tasks-toggle=""
            aria-expanded={showFinished}
            aria-controls={finishedListId}
            onSelect={(event) => {
              // Keep the dropdown open while expanding or collapsing the finished-tasks section.
              event.preventDefault()
              onToggleFinished()
            }}
          >
            <ChevronRight
              className={cn(
                'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                showFinished && 'rotate-90'
              )}
              aria-hidden
            />
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
              {finishedLabel}
            </span>
          </DropdownMenuItem>
          {showFinished ? (
            <div
              id={finishedListId}
              role="group"
              aria-label={t('bots.chats.finishedTasksListAria', 'Finished task chats')}
              data-pelago-desk-finished-tasks-list=""
              className="scrollbar-sleek max-h-56 overflow-y-auto pl-2"
            >
              {finishedTasks.map((chat) => {
                const title = chat.title || t('bots.chats.untitled', 'New chat')
                const finishedAt = chat.finishedTask?.finishedAt ?? chat.lastActiveAt
                const when =
                  finishedAt > 0 ? formatUiShortTimeAgo(finishedAt, undefined, t) : null
                return (
                  <DropdownMenuItem
                    key={chat.chatId}
                    data-pelago-desk-finished-task-item={chat.chatId}
                    onSelect={() => openChat(chat)}
                  >
                    <CheckCircle2
                      className="size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1 truncate">{title}</span>
                    {when ? (
                      <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                        {when}
                      </span>
                    ) : null}
                  </DropdownMenuItem>
                )
              })}
            </div>
          ) : null}
        </>
      ) : null}
      {routineGroups.map((group) => {
        const isOpen = openRoutineKeys.has(group.taskKey)
        return (
          <div key={group.taskKey}>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              data-pelago-desk-routine-group-toggle={group.taskKey}
              aria-expanded={isOpen}
              onSelect={(event) => {
                event.preventDefault()
                toggleRoutineGroup(group.taskKey)
              }}
            >
              <ChevronRight
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                  isOpen && 'rotate-90'
                )}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
                {t('bots.chats.routineTaskGroup', '{{task}} ({{count}})', {
                  task: group.taskName,
                  count: group.items.length
                })}
              </span>
            </DropdownMenuItem>
            {isOpen ? (
              <div className="scrollbar-sleek max-h-48 overflow-y-auto pl-2">
                {group.items.map((chat) => {
                  const title = chat.title || t('bots.chats.untitled', 'New chat')
                  const finishedAt = chat.routineRun?.finishedAt ?? chat.lastActiveAt
                  const when =
                    finishedAt > 0 ? formatUiShortTimeAgo(finishedAt, undefined, t) : null
                  return (
                    <DropdownMenuItem
                      key={chat.chatId}
                      data-pelago-desk-routine-item={chat.chatId}
                      onSelect={() => openChat(chat)}
                    >
                      <CheckCircle2
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate">{title}</span>
                      {when ? (
                        <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                          {when}
                        </span>
                      ) : null}
                    </DropdownMenuItem>
                  )
                })}
              </div>
            ) : null}
          </div>
        )
      })}
      <DropdownMenuSeparator />
    </>
  )
}
