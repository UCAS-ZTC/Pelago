// Shared renderer state for folding and archiving finished-task and routine-run chats.
import { useCallback, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  archivedChatExpiryAt,
  isArchivedChat,
  partitionBotChatsWithArchive
} from '../../../../shared/bots/bot-archived-chats'
import {
  finishedTaskSpokenGraceUntil,
  partitionFinishedTaskChats,
  shouldFoldFinishedTaskChat,
  type FinishedTaskFoldContext
} from '../../../../shared/bots/bot-finished-task-chats'
import {
  partitionRoutineRunChats,
  shouldFoldRoutineRunChat,
  type RoutineRunTaskGroup
} from '../../../../shared/bots/bot-routine-run-chats'
import type { BotSidebarChatView } from '../../../../shared/bots/bot-sidebar-tree'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Worktree } from '../../../../shared/worktree/types'
import { tabOfBotHost } from './use-bot-sidebar-older-chats'

const FINISHED_TASK_CLOCK_MS = 60_000

/** Indexes a bot's chat tree rows by both canonical `chatId` and `/clear` successor `liveSessionId`. */
export function indexChatsBySessionId(
  chats: readonly BotChatTreeChat[]
): Map<string, BotChatTreeChat> {
  const byId = new Map<string, BotChatTreeChat>()
  for (const chat of chats) {
    byId.set(chat.chatId, chat)
    if (chat.liveSessionId) {
      byId.set(chat.liveSessionId, chat)
    }
  }
  return byId
}

function makeHistoricalSidebarView(chat: BotChatTreeChat): BotSidebarChatView<Worktree> {
  return {
    chat,
    foldable: false,
    open: false,
    trailing: chat.lastActiveAt > 0 ? { kind: 'time', at: chat.lastActiveAt } : null,
    lines: [],
    paging: null,
    steps: 0
  }
}

/**
 * Single-pass sidebar split into active chats, non-archived finished tasks, non-archived
 * per-task routine groups, and the archived count (merging untabbed historical chats).
 */
export function splitBotSidebarFoldedChats(
  views: readonly BotSidebarChatView<Worktree>[],
  allChats: readonly BotChatTreeChat[],
  foldCtx: FinishedTaskFoldContext
): {
  active: BotSidebarChatView<Worktree>[]
  finishedTasks: BotSidebarChatView<Worktree>[]
  routineGroups: RoutineRunTaskGroup<BotSidebarChatView<Worktree>>[]
  archivedCount: number
} {
  const listedIds = new Set(views.map((chatView) => chatView.chat.chatId))
  const combined: BotSidebarChatView<Worktree>[] = [...views]
  for (const chat of allChats) {
    if (
      !listedIds.has(chat.chatId) &&
      !chat.closed &&
      (shouldFoldFinishedTaskChat(chat, foldCtx) || shouldFoldRoutineRunChat(chat, foldCtx))
    ) {
      combined.push(makeHistoricalSidebarView(chat))
    }
  }
  const split = partitionBotChatsWithArchive(combined, (chatView) => chatView.chat, foldCtx)
  return {
    active: split.active,
    finishedTasks: split.finishedTasks,
    routineGroups: split.routineGroups,
    archivedCount: split.archived.length
  }
}

/** Splits sidebar chat views into active vs non-archived folded finished tasks. */
export function splitBotSidebarFinishedTasks(
  views: readonly BotSidebarChatView<Worktree>[],
  allChats: readonly BotChatTreeChat[],
  foldCtx: FinishedTaskFoldContext
): { active: BotSidebarChatView<Worktree>[]; finishedTasks: BotSidebarChatView<Worktree>[] } {
  const split = partitionFinishedTaskChats(views, (chatView) => chatView.chat, foldCtx)
  const listedIds = new Set(views.map((chatView) => chatView.chat.chatId))
  const extraFinished: BotSidebarChatView<Worktree>[] = []
  for (const chat of allChats) {
    if (
      !listedIds.has(chat.chatId) &&
      !chat.closed &&
      shouldFoldFinishedTaskChat(chat, foldCtx) &&
      !isArchivedChat(chat, foldCtx)
    ) {
      extraFinished.push(makeHistoricalSidebarView(chat))
    }
  }
  const visibleFinished = split.finishedTasks.filter(
    (chatView) => !isArchivedChat(chatView.chat, foldCtx)
  )
  if (extraFinished.length === 0) {
    return { active: split.active, finishedTasks: visibleFinished }
  }
  const merged = partitionFinishedTaskChats(
    [...visibleFinished, ...extraFinished],
    (chatView) => chatView.chat,
    foldCtx
  ).finishedTasks
  return { active: split.active, finishedTasks: merged }
}

/** Splits sidebar chat views into active vs non-archived per-task routine run groups. */
export function splitBotSidebarRoutineRuns(
  views: readonly BotSidebarChatView<Worktree>[],
  allChats: readonly BotChatTreeChat[],
  foldCtx: FinishedTaskFoldContext
): {
  active: BotSidebarChatView<Worktree>[]
  routineGroups: RoutineRunTaskGroup<BotSidebarChatView<Worktree>>[]
} {
  const split = partitionRoutineRunChats(views, (chatView) => chatView.chat, foldCtx)
  const listedIds = new Set(views.map((chatView) => chatView.chat.chatId))
  const visibleItems = split.routineGroups
    .flatMap((group) => group.items)
    .filter((chatView) => !isArchivedChat(chatView.chat, foldCtx))
  const extraRoutine: BotSidebarChatView<Worktree>[] = []
  for (const chat of allChats) {
    if (
      !listedIds.has(chat.chatId) &&
      !chat.closed &&
      shouldFoldRoutineRunChat(chat, foldCtx) &&
      !isArchivedChat(chat, foldCtx)
    ) {
      extraRoutine.push(makeHistoricalSidebarView(chat))
    }
  }
  const merged = partitionRoutineRunChats(
    [...visibleItems, ...extraRoutine],
    (chatView) => chatView.chat,
    foldCtx
  ).routineGroups
  return { active: split.active, routineGroups: merged }
}

/**
 * Computes live folding & archiving context for a bot's chats:
 * - `activeSessionIds`: tabs the owner is currently viewing (across split groups in this bot's desk)
 * - `pinnedSessionIds`: tabs explicitly pinned by the owner
 * - `now`: advances only when a 24h post-speech window or 7-day archive threshold actually crosses
 */
export function useFinishedTaskFoldContext(
  bot: Pick<Bot, 'hostId' | 'folderWorkspaceId'> | null,
  chats: readonly BotChatTreeChat[],
  options: {
    /** True when the caller is rendered inside the bot's workspace itself (TabBar, TopBar pill). */
    alwaysTrackWorkspaceActiveTabs?: boolean
    /** Additional active session IDs known directly by the caller (e.g. TabBar activeVisibleTabId). */
    extraActiveSessionIds?: readonly string[]
  } = {}
): FinishedTaskFoldContext {
  const homeKey = useMemo(
    () => (bot ? folderWorkspaceKey(bot.folderWorkspaceId) : null),
    [bot]
  )
  const hostId = bot?.hostId ?? null
  const alwaysTrack = options.alwaysTrackWorkspaceActiveTabs === true
  const { activeKey, pinnedKey } = useAppStore(
    useShallow((state) => {
      if (!homeKey || !hostId) {
        return { activeKey: '', pinnedKey: '' }
      }
      const tabs = state.unifiedTabsByWorktree[homeKey] ?? []
      const pinned: string[] = []
      const tabById = new Map<string, (typeof tabs)[number]>()
      for (const tab of tabs) {
        tabById.set(tab.id, tab)
        if (tab.isPinned === true && tabOfBotHost(tab, hostId)) {
          pinned.push(tab.entityId)
        }
      }
      const workspaceInView =
        alwaysTrack ||
        ((state.activeWorkspaceKey ?? state.activeWorktreeId) === homeKey &&
          state.activeView !== 'tasks' &&
          state.activeView !== 'activity' &&
          state.activeView !== 'settings')
      const active: string[] = []
      if (workspaceInView) {
        const groups = state.groupsByWorktree[homeKey] ?? []
        for (const group of groups) {
          const activeTab = group.activeTabId ? tabById.get(group.activeTabId) : undefined
          if (activeTab && tabOfBotHost(activeTab, hostId)) {
            active.push(activeTab.entityId)
          }
        }
      }
      return {
        activeKey: active.join('\u0000'),
        pinnedKey: pinned.join('\u0000')
      }
    })
  )
  const extraKey = options.extraActiveSessionIds?.join('\u0000') ?? ''
  const activeSessionIds = useMemo(() => {
    const ids = new Set<string>()
    if (activeKey) {
      for (const id of activeKey.split('\u0000')) {
        if (id) {
          ids.add(id)
        }
      }
    }
    if (extraKey) {
      for (const id of extraKey.split('\u0000')) {
        if (id) {
          ids.add(id)
        }
      }
    }
    return ids
  }, [activeKey, extraKey])
  const pinnedSessionIds = useMemo(
    () => new Set(pinnedKey ? pinnedKey.split('\u0000').filter(Boolean) : []),
    [pinnedKey]
  )

  const expiryTimes = useMemo(() => {
    const times: number[] = []
    for (const chat of chats) {
      const speechUntil = finishedTaskSpokenGraceUntil(chat)
      if (speechUntil !== null) {
        times.push(speechUntil)
      }
      const archiveAt = archivedChatExpiryAt(chat)
      if (archiveAt !== null) {
        times.push(archiveAt)
      }
    }
    times.sort((a, b) => a - b)
    return times
  }, [chats])

  const countExpired = useCallback(
    (_tick: number) => {
      const now = Date.now()
      let low = 0
      let high = expiryTimes.length
      while (low < high) {
        const mid = (low + high) >> 1
        if (expiryTimes[mid]! <= now) {
          low = mid + 1
        } else {
          high = mid
        }
      }
      return low
    },
    [expiryTimes]
  )

  const expiredCount = useNowSnapshot(
    FINISHED_TASK_CLOCK_MS,
    countExpired,
    countExpired(0) < expiryTimes.length
  )
  // Step `now` only across actual fold/archive boundaries so memoized partitions stay stable between ticks.
  const now =
    expiredCount > 0
      ? expiryTimes[expiredCount - 1]!
      : expiryTimes.length > 0
        ? Math.max(1, expiryTimes[0]! - 1)
        : 1

  return useMemo(
    () => ({ now, activeSessionIds, pinnedSessionIds }),
    [now, activeSessionIds, pinnedSessionIds]
  )
}
