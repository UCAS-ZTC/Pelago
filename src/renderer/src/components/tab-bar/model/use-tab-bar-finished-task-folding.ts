// Splits a bot desk's top tab strip into visible tabs vs folded finished-task dropdown entries,
// publishing the folded unified tab IDs so close commands, shortcuts, and drag-and-drop share one source.
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import type { Bot } from '../../../../../shared/bot-types'
import {
  compareFinishedTaskChats,
  shouldFoldFinishedTaskChat
} from '../../../../../shared/bots/bot-finished-task-chats'
import { shouldFoldRoutineRunChat } from '../../../../../shared/bots/bot-routine-run-chats'
import { openBotSession } from '../../bots/bot-session-open'
import { useBotOwnChatTree } from '../../bots/use-bot-chat-tree'
import {
  indexChatsBySessionId,
  useFinishedTaskFoldContext
} from '../../bots/use-finished-task-chats'
import type { FoldedFinishedTaskTabEntry } from '../FinishedTaskTabsDropdown'
import type { TabBarItem } from './tab-bar-item-model'
import {
  clearFoldedFinishedTaskTabIds,
  publishFoldedFinishedTaskTabIds
} from './folded-finished-task-tabs-registry'

const EMPTY_UNIFIED_IDS: ReadonlySet<string> = new Set()
const EMPTY_FOLDED_ENTRIES: readonly FoldedFinishedTaskTabEntry[] = []

export function useTabBarFinishedTaskFolding({
  bot,
  worktreeId,
  groupId,
  orderedItems,
  activeVisibleTabId,
  pinnedHomeId,
  onActivate,
  onActivateAgentSession
}: {
  bot: Bot | null
  worktreeId: string
  groupId: string
  orderedItems: TabBarItem[]
  activeVisibleTabId: string | null
  pinnedHomeId: string | null
  onActivate: (tabId: string) => void
  onActivateAgentSession?: (tabId: string) => void
}): {
  visibleOrderedItems: TabBarItem[]
  foldedFinishedTasks: readonly FoldedFinishedTaskTabEntry[]
  foldedUnifiedTabIds: ReadonlySet<string>
  onSelectFinishedTask: (entry: FoldedFinishedTaskTabEntry) => void
} {
  const botChatTree = useBotOwnChatTree(bot)
  const activeTabEntityId = useMemo(() => {
    const activeItem = orderedItems.find((item) => item.id === activeVisibleTabId)
    return activeItem?.type === 'agent-session' ? activeItem.data.entityId : null
  }, [orderedItems, activeVisibleTabId])
  const extraActiveSessionIds = useMemo(
    () => (activeTabEntityId ? [activeTabEntityId] : []),
    [activeTabEntityId]
  )
  const foldCtx = useFinishedTaskFoldContext(bot, botChatTree.chats, {
    alwaysTrackWorkspaceActiveTabs: true,
    extraActiveSessionIds
  })

  const { visibleOrderedItems, foldedFinishedTasks, foldedUnifiedTabIds } = useMemo(() => {
    if (!bot || botChatTree.chats.length === 0) {
      return {
        visibleOrderedItems: orderedItems,
        foldedFinishedTasks: EMPTY_FOLDED_ENTRIES,
        foldedUnifiedTabIds: EMPTY_UNIFIED_IDS
      }
    }
    const chatBySessionId = indexChatsBySessionId(botChatTree.chats)
    const visible: TabBarItem[] = []
    const foldedByChatId = new Map<string, FoldedFinishedTaskTabEntry>()
    const foldedUnifiedIds = new Set<string>()
    const visibleChatIds = new Set<string>()
    for (const item of orderedItems) {
      if (
        item.type !== 'agent-session' ||
        item.id === pinnedHomeId ||
        item.isPinned ||
        item.id === activeVisibleTabId
      ) {
        visible.push(item)
        if (item.type === 'agent-session') {
          const matched = chatBySessionId.get(item.data.entityId)
          visibleChatIds.add(matched?.chatId ?? item.data.entityId)
        }
        continue
      }
      const chat = chatBySessionId.get(item.data.entityId)
      const foldFinished = chat && shouldFoldFinishedTaskChat({ ...chat, isPinned: item.isPinned }, foldCtx)
      const foldRoutine = chat && !foldFinished && shouldFoldRoutineRunChat({ ...chat, isPinned: item.isPinned }, foldCtx)
      if (chat && (foldFinished || foldRoutine)) {
        foldedUnifiedIds.add(item.unifiedTabId)
        foldedByChatId.set(chat.chatId, {
          chatId: chat.chatId,
          title: item.data.customLabel?.trim() || chat.title || item.data.label,
          finishedAt: foldFinished ? chat.finishedTask!.finishedAt : chat.routineRun!.finishedAt,
          lastActiveAt: chat.lastActiveAt,
          unifiedTabId: item.unifiedTabId,
          visibleTabId: item.id
        })
      } else {
        visible.push(item)
        visibleChatIds.add(chat?.chatId ?? item.data.entityId)
      }
    }
    for (const chat of botChatTree.chats) {
      const foldFinished = !chat.closed && shouldFoldFinishedTaskChat(chat, foldCtx)
      const foldRoutine = !chat.closed && !foldFinished && shouldFoldRoutineRunChat(chat, foldCtx)
      if (
        !visibleChatIds.has(chat.chatId) &&
        !foldedByChatId.has(chat.chatId) &&
        (foldFinished || foldRoutine)
      ) {
        foldedByChatId.set(chat.chatId, {
          chatId: chat.chatId,
          title: chat.title,
          finishedAt: foldFinished ? chat.finishedTask!.finishedAt : chat.routineRun!.finishedAt,
          lastActiveAt: chat.lastActiveAt
        })
      }
    }
    if (foldedByChatId.size === 0) {
      return {
        visibleOrderedItems: orderedItems,
        foldedFinishedTasks: EMPTY_FOLDED_ENTRIES,
        foldedUnifiedTabIds: EMPTY_UNIFIED_IDS
      }
    }
    const entries = [...foldedByChatId.values()].sort(compareFinishedTaskChats)
    return {
      visibleOrderedItems: visible,
      foldedFinishedTasks: entries,
      foldedUnifiedTabIds: foldedUnifiedIds.size === 0 ? EMPTY_UNIFIED_IDS : foldedUnifiedIds
    }
  }, [bot, botChatTree.chats, orderedItems, activeVisibleTabId, pinnedHomeId, foldCtx])

  const ownerRef = useRef<symbol | null>(null)
  useLayoutEffect(() => {
    const owner = ownerRef.current ?? Symbol('tab-bar-folded-finished-tasks')
    ownerRef.current = owner
    publishFoldedFinishedTaskTabIds(worktreeId, groupId, owner, foldedUnifiedTabIds)
    return () => clearFoldedFinishedTaskTabIds(worktreeId, groupId, owner)
  }, [worktreeId, groupId, foldedUnifiedTabIds])

  const onSelectFinishedTask = useCallback(
    (entry: FoldedFinishedTaskTabEntry) => {
      if (entry.unifiedTabId && onActivateAgentSession) {
        onActivateAgentSession(entry.unifiedTabId)
        return
      }
      if (entry.visibleTabId) {
        onActivate(entry.visibleTabId)
        return
      }
      if (bot) {
        openBotSession(bot, entry.chatId)
      }
    },
    [bot, onActivate, onActivateAgentSession]
  )

  return { visibleOrderedItems, foldedFinishedTasks, foldedUnifiedTabIds, onSelectFinishedTask }
}
