// Pure folding rules for chats created by scheduled or event-triggered automatic runs.
// Clean finished runs fold under their task/rule name; running, failed, needs-owner, or
// owner-spoken chats stay visible in the employee's chat list (and are never deleted).
import type { BotChatOrigin, BotChatTreeWorker } from './bot-chat-tree'
import type { FinishedTaskFoldContext } from './bot-finished-task-chats'

/** Routine scheduled/event run metadata projected onto a bot chat tree entry. */
export type BotChatRoutineRun = {
  /** Stable grouping key (`auto:<automationId>` or `event-rule:<ruleId>`). */
  taskKey: string
  /** Display name of the scheduled task or event rule ("收进该任务名下"). */
  taskName: string
  source: 'scheduled' | 'event'
  runId: string
  finishedAt: number
  /** True when the owner has spoken in this chat — keeps it visible. */
  ownerSpoke?: boolean
  /** True when the run failed, needs owner action, or has a pending question/approval — keeps it visible. */
  needsAttention?: boolean
}

export type BotChatRowRoutineRun = {
  taskKey: string
  taskName: string
  source: 'scheduled' | 'event'
  runId: string
  finishedAt: number
  folded: boolean
}

export type RoutineRunChatCandidate = {
  chatId: string
  liveSessionId?: string
  origin?: BotChatOrigin
  home?: boolean
  live?: 'replying' | 'needs-you' | 'idle'
  running?: readonly Pick<BotChatTreeWorker, 'state'>[]
  runningTotal?: number
  lastActiveAt: number
  routineRun?: BotChatRoutineRun
  self?: boolean
  isPinned?: boolean
}

export type RoutineRunTaskGroup<T> = {
  taskKey: string
  taskName: string
  source: 'scheduled' | 'event'
  latestFinishedAt: number
  items: T[]
}

/** Whether a scheduled/event run chat should fold under its task name right now. */
export function shouldFoldRoutineRunChat(
  chat: RoutineRunChatCandidate,
  ctx: FinishedTaskFoldContext
): boolean {
  const rr = chat.routineRun
  if (!rr) {
    return false
  }
  if (chat.origin === 'home' || chat.home) {
    return false
  }
  // Never fold if the run failed, needs owner action, or the owner spoke in this chat.
  if (rr.needsAttention || rr.ownerSpoke) {
    return false
  }
  const ids = chat.liveSessionId ? [chat.chatId, chat.liveSessionId] : [chat.chatId]
  if (chat.isPinned || ids.some((id) => ctx.pinnedSessionIds?.has(id))) {
    return false
  }
  if (chat.self || ids.some((id) => ctx.activeSessionIds?.has(id))) {
    return false
  }
  if (
    chat.live === 'needs-you' ||
    chat.live === 'replying' ||
    (chat.runningTotal ?? 0) > 0 ||
    (chat.running?.some((worker) => worker.state === 'needs-you') ?? false)
  ) {
    return false
  }
  return true
}

function compareRoutineRunEntries(
  a: { finishedAt: number; lastActiveAt: number; chatId: string },
  b: { finishedAt: number; lastActiveAt: number; chatId: string }
): number {
  return (
    b.finishedAt - a.finishedAt ||
    b.lastActiveAt - a.lastActiveAt ||
    (a.chatId < b.chatId ? -1 : a.chatId > b.chatId ? 1 : 0)
  )
}

/**
 * Splits items into active items (preserving order) and folded routine-run groups grouped by
 * `taskKey` ("收进该任务名下"), ordered by each task's most recent finished run.
 */
export function partitionRoutineRunChats<T>(
  items: readonly T[],
  getChat: (item: T) => RoutineRunChatCandidate | null,
  ctx: FinishedTaskFoldContext
): { active: T[]; routineGroups: RoutineRunTaskGroup<T>[] } {
  const active: T[] = []
  const byTask = new Map<
    string,
    {
      taskKey: string
      taskName: string
      source: 'scheduled' | 'event'
      latestFinishedAt: number
      entries: { item: T; finishedAt: number; lastActiveAt: number; chatId: string }[]
    }
  >()

  for (const item of items) {
    const chat = getChat(item)
    if (chat && shouldFoldRoutineRunChat(chat, ctx)) {
      const rr = chat.routineRun!
      const entry = {
        item,
        finishedAt: rr.finishedAt,
        lastActiveAt: chat.lastActiveAt,
        chatId: chat.chatId
      }
      const existing = byTask.get(rr.taskKey)
      if (existing) {
        existing.entries.push(entry)
        if (rr.finishedAt > existing.latestFinishedAt) {
          existing.latestFinishedAt = rr.finishedAt
          existing.taskName = rr.taskName
        }
      } else {
        byTask.set(rr.taskKey, {
          taskKey: rr.taskKey,
          taskName: rr.taskName,
          source: rr.source,
          latestFinishedAt: rr.finishedAt,
          entries: [entry]
        })
      }
    } else {
      active.push(item)
    }
  }

  const routineGroups: RoutineRunTaskGroup<T>[] = [...byTask.values()]
    .sort(
      (a, b) =>
        b.latestFinishedAt - a.latestFinishedAt ||
        (a.taskName < b.taskName ? -1 : a.taskName > b.taskName ? 1 : 0)
    )
    .map((group) => {
      group.entries.sort(compareRoutineRunEntries)
      return {
        taskKey: group.taskKey,
        taskName: group.taskName,
        source: group.source,
        latestFinishedAt: group.latestFinishedAt,
        items: group.entries.map((e) => e.item)
      }
    })

  return { active, routineGroups }
}
