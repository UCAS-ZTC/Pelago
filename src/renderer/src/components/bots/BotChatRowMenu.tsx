// A bot chat row's menu, the same from its ⋯ and a right-click, in the Chats tab and the sidebar:
// Open, then Delete chat (stopping it when it runs), off with the reason while it can't go. The live
// Home, where the agent's mail and connectors land, has no Delete.
import type React from 'react'
import { ArrowUpRight, Ellipsis, GitMerge, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { runWithFinally } from '@/lib/run-with-finally'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  useDeleteOrcaChat,
  useOrcaChatDeleteHostReason
} from '@/lib/agent-session/chat-deletion/orca-chat-delete'
import { scheduleDelayedUndoDelete } from '@/lib/agent-session/chat-deletion/use-delayed-undo-chat-delete'
import type { Bot } from '../../../../shared/bot-types'
import { botChatOffersDelete, type BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'

type MenuKind = 'dropdown' | 'context'

const inFlightContextMerges = new Set<string>()

function BotChatMenuItems({
  bot,
  chat,
  kind,
  onOpen
}: {
  bot: Bot
  chat: BotChatTreeChat
  kind: MenuKind
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const deleteChat = useDeleteOrcaChat()
  const hostReason = useOrcaChatDeleteHostReason(bot.hostId)
  const offline = useBotHostOffline(bot.hostId)
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  const Separator = kind === 'context' ? ContextMenuSeparator : DropdownMenuSeparator
  const label = t('bots.chats.delete', 'Delete chat')
  const isLiveHome = chat.origin === 'home' && !chat.closed
  const sourceSessionId = chat.liveSessionId ?? chat.chatId
  const canRescueContext = Boolean(
    !isLiveHome &&
    !chat.run &&
    bot.chatSessionId &&
    !isBotGroupMemberSession(chat.chatId) &&
    !isBotGroupMemberSession(sourceSessionId)
  )
  const mergeKey = `${bot.hostId}:${bot.id}:${sourceSessionId}`
  const mergeBlockedReason = offline
    ? t('ztc.modelSwitch.mergeContextOffline', 'This host is currently offline.')
    : null
  const mergeLabel = t('ztc.modelSwitch.mergeContextAction', 'Merge context into Home Chat')
  const handleMergeContext = async (): Promise<void> => {
    if (offline || !bot.chatSessionId || inFlightContextMerges.has(mergeKey)) {
      return
    }
    const target = ipcOrRuntimeTargetForHostId(bot.hostId)
    if (!target) {
      toast.error(t('ztc.modelSwitch.mergeContextFailed', 'Could not merge chat context'))
      return
    }
    inFlightContextMerges.add(mergeKey)
    await runWithFinally(
      async () => {
        try {
          const res = await callRuntimeRpc<{ messageCount: number; sourceTitle: string }>(
            target,
            'bots.chat.mergeContext',
            { botId: bot.id, sourceSessionId }
          )
          toast.success(
            t(
              'ztc.modelSwitch.mergeContextSuccess',
              'Merged {{count}} messages from "{{title}}" into Home Chat. They will be included on your next message.',
              { count: res.messageCount, title: res.sourceTitle }
            )
          )
        } catch (error) {
          const msg = error instanceof Error ? error.message : ''
          toast.error(
            /method_not_found|unknown method/i.test(msg)
              ? t(
                  'ztc.modelSwitch.mergeUpgradeRequired',
                  'This host needs an update to merge historical chat context.'
                )
              : msg || t('ztc.modelSwitch.mergeContextFailed', 'Could not merge chat context')
          )
        }
      },
      () => {
        inFlightContextMerges.delete(mergeKey)
      }
    )
  }
  return (
    <>
      <Item onSelect={onOpen}>
        <ArrowUpRight className="size-3.5" />
        {t('bots.chats.open', 'Open')}
      </Item>
      {canRescueContext ? (
        <MenuItemBlockedReason
          reason={mergeBlockedReason}
          label={mergeLabel}
          side={kind === 'context' ? 'right' : 'left'}
          render={(blocked) => (
            <Item
              {...blocked}
              disabled={Boolean(mergeBlockedReason) || inFlightContextMerges.has(mergeKey)}
              onSelect={mergeBlockedReason ? undefined : () => void handleMergeContext()}
            >
              <GitMerge className="size-3.5" />
              {mergeLabel}
            </Item>
          )}
        />
      ) : null}
      {botChatOffersDelete(chat) ? (
        <>
          <Separator />
          <DeleteItem
            label={label}
            reason={hostReason}
            kind={kind}
            onDelete={() =>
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
          />
        </>
      ) : null}
    </>
  )
}

function DeleteItem({
  label,
  reason,
  kind,
  onDelete
}: {
  label: string
  reason: string | null
  kind: MenuKind
  onDelete: () => void
}): React.JSX.Element {
  const Item = kind === 'context' ? ContextMenuItem : DropdownMenuItem
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side={kind === 'context' ? 'right' : 'left'}
      render={(blocked) => (
        <Item variant="destructive" {...blocked} onSelect={reason ? undefined : onDelete}>
          <Trash2 className="size-3.5" />
          {label}
        </Item>
      )}
    />
  )
}

/** Whether the row offers the menu: a terminal-only run has no chat to delete. */
export function botChatHasMenu(chat: BotChatTreeChat): boolean {
  return !chat.run
}

/** Right-click on the row opens the menu. */
export function BotChatContextMenu({
  bot,
  chat,
  onOpen,
  children
}: {
  bot: Bot
  chat: BotChatTreeChat
  onOpen: () => void
  children: React.ReactElement
}): React.JSX.Element {
  if (!botChatHasMenu(chat)) {
    return children
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-auto min-w-52 max-w-72">
        <BotChatMenuItems bot={bot} chat={chat} kind="context" onOpen={onOpen} />
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** The row's ⋯, shown on hover, focus or while open; rows using it carry `group/bot-chat`. */
export function BotChatMoreButton({
  bot,
  chat,
  onOpen,
  className
}: {
  bot: Bot
  chat: BotChatTreeChat
  onOpen: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!botChatHasMenu(chat)) {
    return null
  }
  return (
    <DropdownMenu modal={false}>
      {/* Shown on hover, focus or while open. */}
      <span
        data-chat-menu=""
        className={cn(
          'opacity-0 group-hover/bot-chat:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100',
          className
        )}
      >
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost-on-accent"
            size="icon-xs"
            aria-label={t('bots.chats.actions', 'Chat actions')}
            // Positioned, so it sits over a row's own full-size button.
            className="relative"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
      </span>
      {/* React bubbles portal events to the row, which would open the chat on a menu pick. */}
      <DropdownMenuContent
        align="end"
        className="w-auto min-w-52 max-w-72"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <BotChatMenuItems bot={bot} chat={chat} kind="dropdown" onOpen={onOpen} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
