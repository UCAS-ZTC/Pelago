// Pure auto-archiving rules for folded finished-task and routine-run chats.
// Computed live from current timestamps and fold eligibility (no database writes, migrations, or deletions).
import { isBotGroupMemberSession } from './bot-group'
import {
  compareFinishedTaskChats,
  shouldFoldFinishedTaskChat,
  type FinishedTaskChatCandidate,
  type FinishedTaskFoldContext
} from './bot-finished-task-chats'
import {
  shouldFoldRoutineRunChat,
  type RoutineRunChatCandidate,
  type RoutineRunTaskGroup
} from './bot-routine-run-chats'

/** Archive a folded finished-task or routine-run chat once quiet for 7 full days. */
export const ARCHIVED_CHAT_AFTER_MS = 7 * 24 * 60 * 60 * 1000

export type ArchivedChatCandidate = FinishedTaskChatCandidate &
  RoutineRunChatCandidate & {
    /** True when the chat currently holds an unsent composer draft. */
    hasUnsentDraft?: boolean
  }

export type ArchivedChatContext = FinishedTaskFoldContext & {
  /** Session IDs with an unsent composer draft; never archive or close. */
  draftSessionIds?: ReadonlySet<string>
}

export function isValidArchiveTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function hasDraft(chat: ArchivedChatCandidate, ctx: ArchivedChatContext): boolean {
  if (chat.hasUnsentDraft) {
    return true
  }
  const drafts = ctx.draftSessionIds
  if (!drafts || drafts.size === 0) {
    return false
  }
  return (
    drafts.has(chat.chatId) ||
    (chat.liveSessionId !== undefined && drafts.has(chat.liveSessionId))
  )
}

/**
 * Latest activity timestamp among completion time, last spoken time, and `lastActiveAt`.
 * Returns `null` when any required or present timestamp is missing or not a valid positive finite number.
 */
export function archivedChatActivityAt(
  chat: ArchivedChatCandidate,
  fold?: { finished: boolean; routine: boolean }
): number | null {
  if (!isValidArchiveTimestamp(chat.lastActiveAt)) {
    return null
  }
  const useFinished = fold ? fold.finished : Boolean(chat.finishedTask)
  const useRoutine = fold ? fold.routine : Boolean(chat.routineRun)
  let latest = chat.lastActiveAt
  let hasCompletionTime = false

  if (useFinished) {
    const ft = chat.finishedTask
    if (!ft || !isValidArchiveTimestamp(ft.finishedAt)) {
      return null
    }
    hasCompletionTime = true
    if (ft.finishedAt > latest) {
      latest = ft.finishedAt
    }
    // `0` is the host sentinel for "no separate lastTurn spoken timestamp"; any other non-positive/NaN value is invalid.
    if (ft.lastSpokenAt !== undefined && ft.lastSpokenAt !== 0) {
      if (!isValidArchiveTimestamp(ft.lastSpokenAt)) {
        return null
      }
      if (ft.lastSpokenAt > latest) {
        latest = ft.lastSpokenAt
      }
    }
  }

  if (useRoutine) {
    const rr = chat.routineRun
    if (!rr || !isValidArchiveTimestamp(rr.finishedAt)) {
      return null
    }
    hasCompletionTime = true
    if (rr.finishedAt > latest) {
      latest = rr.finishedAt
    }
  }

  return hasCompletionTime ? latest : null
}

/**
 * Whether a chat is archived right now:
 * - Already eligible to fold as a finished task or clean routine run.
 * - Not Home Chat, a group room session, pinned, active/viewed, replying/running, awaiting approval/question, or holding a draft.
 * - Latest activity (max of completion time, last spoken time, and `lastActiveAt`) is valid and at least 7 days old.
 */
export function isArchivedChat(chat: ArchivedChatCandidate, ctx: ArchivedChatContext): boolean {
  if (!isValidArchiveTimestamp(ctx.now)) {
    return false
  }
  if (
    chat.origin === 'home' ||
    chat.home ||
    isBotGroupMemberSession(chat.chatId) ||
    isBotGroupMemberSession(chat.liveSessionId) ||
    chat.finishedTask?.hasPendingQuestionOrApproval ||
    hasDraft(chat, ctx)
  ) {
    return false
  }
  const foldFinished = shouldFoldFinishedTaskChat(chat, ctx)
  const foldRoutine = shouldFoldRoutineRunChat(chat, ctx)
  if (!foldFinished && !foldRoutine) {
    return false
  }
  const latestAt = archivedChatActivityAt(chat, { finished: foldFinished, routine: foldRoutine })
  if (latestAt === null) {
    return false
  }
  return ctx.now - latestAt >= ARCHIVED_CHAT_AFTER_MS
}

/** Timestamp when this chat will reach the 7-day archive threshold if it stays quiet, or `null` when not archivable. */
export function archivedChatExpiryAt(chat: ArchivedChatCandidate): number | null {
  if (
    chat.origin === 'home' ||
    chat.home ||
    isBotGroupMemberSession(chat.chatId) ||
    isBotGroupMemberSession(chat.liveSessionId)
  ) {
    return null
  }
  const hasFinished = Boolean(chat.finishedTask)
  const hasRoutine = Boolean(chat.routineRun && !chat.routineRun.ownerSpoke && !chat.routineRun.needsAttention)
  if (!hasFinished && !hasRoutine) {
    return null
  }
  const latestAt = archivedChatActivityAt(chat, { finished: hasFinished, routine: hasRoutine })
  return latestAt === null ? null : latestAt + ARCHIVED_CHAT_AFTER_MS
}

export function compareArchivedChats(
  a: { activityAt: number; chatId: string },
  b: { activityAt: number; chatId: string }
): number {
  return (
    b.activityAt - a.activityAt ||
    (a.chatId < b.chatId ? -1 : a.chatId > b.chatId ? 1 : 0)
  )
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

export type PartitionedBotChats<T> = {
  active: T[]
  finishedTasks: T[]
  routineGroups: RoutineRunTaskGroup<T>[]
  archived: T[]
}

/**
 * Single-pass partition into active chats, non-archived finished tasks, non-archived routine-run
 * task groups, and archived chats (sorted by latest activity descending).
 */
export function partitionBotChatsWithArchive<T>(
  items: readonly T[],
  getChat: (item: T) => ArchivedChatCandidate | null,
  ctx: ArchivedChatContext
): PartitionedBotChats<T> {
  const active: T[] = []
  const finishedEntries: { item: T; finishedAt: number; lastActiveAt: number; chatId: string }[] =
    []
  const archivedEntries: { item: T; activityAt: number; chatId: string }[] = []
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
  const validNow = isValidArchiveTimestamp(ctx.now)

  for (const item of items) {
    const chat = getChat(item)
    if (!chat) {
      active.push(item)
      continue
    }
    const foldFinished = shouldFoldFinishedTaskChat(chat, ctx)
    const foldRoutine = !foldFinished && shouldFoldRoutineRunChat(chat, ctx)
    if (!foldFinished && !foldRoutine) {
      active.push(item)
      continue
    }
    if (
      validNow &&
      !isBotGroupMemberSession(chat.chatId) &&
      !isBotGroupMemberSession(chat.liveSessionId) &&
      !chat.finishedTask?.hasPendingQuestionOrApproval &&
      !hasDraft(chat, ctx)
    ) {
      const activityAt = archivedChatActivityAt(chat, {
        finished: foldFinished,
        routine: foldRoutine
      })
      if (activityAt !== null && ctx.now - activityAt >= ARCHIVED_CHAT_AFTER_MS) {
        archivedEntries.push({ item, activityAt, chatId: chat.chatId })
        continue
      }
    }
    if (foldFinished) {
      finishedEntries.push({
        item,
        finishedAt: chat.finishedTask!.finishedAt,
        lastActiveAt: chat.lastActiveAt,
        chatId: chat.chatId
      })
      continue
    }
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
  }

  finishedEntries.sort(compareFinishedTaskChats)
  archivedEntries.sort(compareArchivedChats)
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
        items: group.entries.map((entry) => entry.item)
      }
    })

  return {
    active,
    finishedTasks: finishedEntries.map((entry) => entry.item),
    routineGroups,
    archived: archivedEntries.map((entry) => entry.item)
  }
}
