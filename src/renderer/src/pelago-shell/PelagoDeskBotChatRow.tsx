// Individual employee chat row inside PelagoDeskBotChatsMenuSection with status slot, unread emphasis, merge-to-Home, and undoable delete.
import { Check, CheckCircle2, GitMerge, Trash2 } from 'lucide-react'
import { BotChatStatusSlot } from '@/components/bots/BotChatOriginIcon'
import {
  canBotChatMergeContext,
  isBotChatContextMergeInFlight,
  mergeBotChatContextIntoHome
} from '@/components/bots/bot-chat-merge-context'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  useDeleteOrcaChat,
  useOrcaChatDeleteHostReason
} from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import { scheduleDelayedUndoDelete } from '@/lib/agent-session/chat-deletion/use-delayed-undo-chat-delete'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../shared/bot-types'
import { botChatOffersDelete, type BotChatTreeChat } from '../../../shared/bots/bot-chat-tree'

export function PelagoDeskBotChatRow({
  bot,
  chat,
  title,
  current = false,
  when = null,
  variant = 'active',
  dataAttrName,
  onOpen
}: {
  bot: Bot
  chat: BotChatTreeChat
  title: string
  current?: boolean
  when?: string | null
  variant?: 'active' | 'archived'
  dataAttrName:
    | 'data-pelago-desk-chat-item'
    | 'data-pelago-desk-finished-task-item'
    | 'data-pelago-desk-routine-item'
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(bot.hostId)
  const deleteChat = useDeleteOrcaChat()
  const hostReason = useOrcaChatDeleteHostReason(bot.hostId)

  const canMerge = canBotChatMergeContext(bot, chat)
  const canDelete = botChatOffersDelete(chat)
  const mergeInFlight = isBotChatContextMergeInFlight(bot, chat)
  const mergeBlockedReason = offline
    ? t('ztc.modelSwitch.mergeContextOffline', 'This host is currently offline.')
    : null
  const mergeLabel = t('ztc.modelSwitch.mergeContextAction', 'Merge context into Home Chat')
  const deleteLabel = t('bots.chats.delete', 'Delete chat')
  const dataProp = { [dataAttrName]: chat.chatId }

  const handleMerge = (event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    if (mergeBlockedReason || mergeInFlight) {
      return
    }
    void mergeBotChatContextIntoHome({ bot, chat, offline, t })
  }

  const handleDelete = (event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    if (hostReason) {
      return
    }
    scheduleDelayedUndoDelete({
      key: `bot-chat:${bot.hostId}:${chat.chatId}`,
      label: chat.title ?? undefined,
      onCommitDelete: () =>
        void deleteChat({
          hostId: bot.hostId,
          sessionId: chat.chatId,
          skipConfirm: true
        })
    })
  }

  return (
    <div className="group/desk-chat flex items-center gap-0.5 rounded-sm pr-0.5">
      <DropdownMenuItem
        {...dataProp}
        aria-current={current ? 'true' : undefined}
        onSelect={onOpen}
        className="min-w-0 flex-1"
      >
        {variant === 'active' ? (
          <BotChatStatusSlot chat={chat} iconClassName="size-3.5" className="size-3.5" />
        ) : (
          <CheckCircle2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <span
          className={cn(
            'min-w-0 flex-1 truncate',
            (current || chat.unread) && 'font-semibold'
          )}
        >
          {title}
        </span>
        {chat.unread && !current ? (
          <span
            aria-hidden
            data-pelago-chat-unread-dot=""
            className="size-1.5 shrink-0 rounded-full bg-primary"
          />
        ) : null}
        {current ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
        {!current && when ? (
          <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">{when}</span>
        ) : null}
      </DropdownMenuItem>
      {canMerge ? (
        <button
          type="button"
          data-pelago-desk-chat-merge={chat.chatId}
          aria-label={mergeLabel}
          title={mergeBlockedReason ?? mergeLabel}
          disabled={Boolean(mergeBlockedReason) || mergeInFlight}
          onClick={handleMerge}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-70 transition-colors hover:bg-accent hover:text-accent-foreground group-hover/desk-chat:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35"
        >
          <GitMerge className="size-3.5" aria-hidden />
        </button>
      ) : null}
      {canDelete ? (
        <button
          type="button"
          data-pelago-desk-chat-delete={chat.chatId}
          aria-label={deleteLabel}
          title={hostReason ?? deleteLabel}
          disabled={Boolean(hostReason)}
          onClick={handleDelete}
          className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-70 transition-colors hover:bg-destructive/10 hover:text-destructive group-hover/desk-chat:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35"
        >
          <Trash2 className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}
