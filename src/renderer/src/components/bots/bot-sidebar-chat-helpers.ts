// Pure display/projection helpers extracted from BotSidebarChats.tsx.
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import type { Translate } from '@/i18n/use-translate'
import {
  chatFoldSummary,
  type BotChatTreeChat
} from '../../../../shared/bots/bot-chat-tree'
import type { Worktree } from '../../../../shared/worktree/types'
import type {
  BotSidebarChatTrailing,
  BotSidebarChatView
} from '../../../../shared/bots/bot-sidebar-tree'

/** An older chat's row with nothing under it: no fold, no workspace lines, its time at the edge. */
export function olderRowView(
  chatView: BotSidebarChatView<Worktree>
): BotSidebarChatView<Worktree> {
  const at = chatView.chat.lastActiveAt
  return {
    ...chatView,
    foldable: false,
    open: false,
    lines: [],
    paging: null,
    trailing: at > 0 ? { kind: 'time', at } : null
  }
}

export function chatTitle(t: Translate, chat: BotChatTreeChat): string {
  return chat.origin === 'home' ? t('bots.chats.home', 'Home Chat') : chat.title
}

export function trailingText(
  t: Translate,
  trailing: BotSidebarChatTrailing | null
): string | null {
  if (!trailing) {
    return null
  }
  return trailing.kind === 'summary'
    ? chatFoldSummary(t, trailing.counts)
    : formatUiShortTimeAgo(trailing.at, undefined, t)
}
