// Shared renderer state for folding finished-task chats: active tabs, pinned tabs, and 24h speech expiry.
import { useCallback, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useNowSnapshot } from '@/lib/window-activity/use-now'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import {
  nextFinishedTaskFoldExpiry,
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

/** Splits sidebar chat views into active vs folded finished tasks, merging non-closed historical finished chats. */
export function splitBotSidebarFinishedTasks(
  views: readonly BotSidebarChatView<Worktree>[],
  allChats: readonly BotChatTreeChat[],
  foldCtx: FinishedTaskFoldContext
): { active: BotSidebarChatView<Worktree>[]; finishedTasks: BotSidebarChatView<Worktree>[] } {
  const split = partitionFinishedTaskChats(views, (chatView) => chatView.chat, foldCtx)
  const listedIds = new Set(views.map((chatView) => chatView.chat.chatId))
  const extraFinished: BotSidebarChatView<Worktree>[] = []
  for (const chat of allChats) {
    if (!listedIds.has(chat.chatId) && !chat.closed && shouldFoldFinishedTaskChat(chat, foldCtx)) {
      extraFinished.push({
        chat,
        foldable: false,
        open: false,
        trailing: chat.lastActiveAt > 0 ? { kind: 'time', at: chat.lastActiveAt } : null,
        lines: [],
        paging: null,
        steps: 0
      })
    }
  }
  if (extraFinished.length === 0) {
    return split
  }
  const merged = partitionFinishedTaskChats(
    [...split.finishedTasks, ...extraFinished],
    (chatView) => chatView.chat,
    foldCtx
  ).finishedTasks
  return { active: split.active, finishedTasks: merged }
}

/** Splits sidebar chat views into active vs folded per-task routine run groups, including untabbed clean runs. */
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
  const extraRoutine: BotSidebarChatView<Worktree>[] = []
  for (const chat of allChats) {
    if (!listedIds.has(chat.chatId) && !chat.closed && shouldFoldRoutineRunChat(chat, foldCtx)) {
      extraRoutine.push({
        chat,
        foldable: false,
        open: false,
        trailing: chat.lastActiveAt > 0 ? { kind: 'time', at: chat.lastActiveAt } : null,
        lines: [],
        paging: null,
        steps: 0
      })
    }
  }
  if (extraRoutine.length === 0) {
    return split
  }
  const merged = partitionRoutineRunChats(
    [...split.routineGroups.flatMap((g) => g.items), ...extraRoutine],
    (chatView) => chatView.chat,
    foldCtx
  ).routineGroups
  return { active: split.active, routineGroups: merged }
}

/**
 * Computes live folding context for a bot's finished-task chats:
 * - `activeSessionIds`: tabs the owner is currently viewing (across split groups in this bot's desk)
 * - `pinnedSessionIds`: tabs explicitly pinned by the owner
 * - `now`: advances only while at least one finished-task chat has an unexpired 24h post-speech window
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
      const next = nextFinishedTaskFoldExpiry([chat], Number.NEGATIVE_INFINITY)
      if (next !== null) {
        times.push(next)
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
  const now = expiredCount === 0 ? 0 : expiryTimes[expiredCount - 1]!

  return useMemo(
    () => ({ now, activeSessionIds, pinnedSessionIds }),
    [now, activeSessionIds, pinnedSessionIds]
  )
}
