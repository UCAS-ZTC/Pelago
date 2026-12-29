// Pure folding rules for chats that belong to delegated tasks in a terminal state.
// Evaluated live from current delegation status (no one-time migration) and shared by host, CLI, and UI.
import type { PelagoDelegationStatus } from '../ztc-bots/pelago-delegation-contract'
import type { BotChatOrigin, BotChatTreeWorker } from './bot-chat-tree'

/** Hold a finished-task chat unfolded for 24 hours after anyone speaks in it post-completion. */
export const FINISHED_TASK_SPEECH_GRACE_MS = 24 * 60 * 60 * 1000

/** Finished-task delegation metadata projected onto a bot chat tree entry. */
export type BotChatFinishedTask = {
  delegationId: string
  status: PelagoDelegationStatus
  /** When the delegation reached its terminal state (settledAt ?? updatedAt). */
  finishedAt: number
  /** Latest spoken turn timestamp from the session record (excluding a canceled task's own stop);
   *  when absent, callers fall back to `chat.lastActiveAt`. */
  lastSpokenAt?: number
  /** True when the host knows this chat or delegation has an unanswered question or pending approval. */
  hasPendingQuestionOrApproval?: boolean
}

export type FinishedTaskFoldContext = {
  now: number
  /** Session IDs currently open/focused in the active view (owner is looking at them). */
  activeSessionIds?: ReadonlySet<string>
  /** Session IDs explicitly pinned by the owner. */
  pinnedSessionIds?: ReadonlySet<string>
}

export type FinishedTaskChatCandidate = {
  chatId: string
  liveSessionId?: string
  origin?: BotChatOrigin
  home?: boolean
  live?: 'replying' | 'needs-you' | 'idle'
  running?: readonly Pick<BotChatTreeWorker, 'state'>[]
  runningTotal?: number
  lastActiveAt: number
  finishedTask?: BotChatFinishedTask
  self?: boolean
  isPinned?: boolean
}

/**
 * Whether a delegation row is in a terminal state whose chat may fold away:
 * - `accepted`: accepted by owner or manager.
 * - `canceled`: canceled, or closed after failure/escalation (Close action transitions to `canceled`).
 * - `rejected` with non-null `settledAt`: historical terminal rejection (live rework transitions to
 *   `in_progress` with `settledAt: null`, while active rework rows with `settledAt: null` stay open).
 * `submitted` (awaiting acceptance), `assigned`, `in_progress`, `stalled`, `escalated`, and unclosed
 * `failed` delegations are NOT finished and never fold.
 */
export function isTerminalDelegationForFold(delegation: {
  status: PelagoDelegationStatus
  settledAt: number | null
}): boolean {
  if (delegation.status === 'accepted' || delegation.status === 'canceled') {
    return true
  }
  if (delegation.status === 'rejected' && delegation.settledAt !== null) {
    return true
  }
  return false
}

/** Timestamp when post-completion speech stops holding this chat unfolded, or null if nobody spoke after completion. */
export function finishedTaskSpokenGraceUntil(
  chat: Pick<FinishedTaskChatCandidate, 'lastActiveAt' | 'finishedTask'>
): number | null {
  const ft = chat.finishedTask
  if (!ft || !isTerminalDelegationForFold({ status: ft.status, settledAt: ft.finishedAt })) {
    return null
  }
  const spokenAt = ft.lastSpokenAt !== undefined ? ft.lastSpokenAt : chat.lastActiveAt
  if (
    typeof spokenAt === 'number' &&
    Number.isFinite(spokenAt) &&
    spokenAt > ft.finishedAt
  ) {
    return spokenAt + FINISHED_TASK_SPEECH_GRACE_MS
  }
  return null
}

/** Whether a chat belongs to a finished task and should fold into the collapsed "Finished tasks" group now. */
export function shouldFoldFinishedTaskChat(
  chat: FinishedTaskChatCandidate,
  ctx: FinishedTaskFoldContext
): boolean {
  const ft = chat.finishedTask
  if (!ft || !isTerminalDelegationForFold({ status: ft.status, settledAt: ft.finishedAt })) {
    return false
  }
  if (chat.origin === 'home' || chat.home) {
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
    ft.hasPendingQuestionOrApproval ||
    chat.live === 'needs-you' ||
    chat.live === 'replying' ||
    (chat.runningTotal ?? 0) > 0 ||
    (chat.running?.some((worker) => worker.state === 'needs-you') ?? false)
  ) {
    return false
  }
  const graceUntil = finishedTaskSpokenGraceUntil(chat)
  if (graceUntil !== null && Number.isFinite(ctx.now) && ctx.now < graceUntil) {
    return false
  }
  return true
}

/** Sorts folded finished-task entries by finishedAt descending, then lastActiveAt descending, then chatId ascending. */
export function compareFinishedTaskChats(
  a: { finishedAt: number; lastActiveAt: number; chatId: string },
  b: { finishedAt: number; lastActiveAt: number; chatId: string }
): number {
  return (
    b.finishedAt - a.finishedAt ||
    b.lastActiveAt - a.lastActiveAt ||
    (a.chatId < b.chatId ? -1 : a.chatId > b.chatId ? 1 : 0)
  )
}

/** Splits items into active items (preserving input order) and folded finished-task items sorted by finishedAt descending. */
export function partitionFinishedTaskChats<T>(
  items: readonly T[],
  getChat: (item: T) => FinishedTaskChatCandidate | null,
  ctx: FinishedTaskFoldContext
): { active: T[]; finishedTasks: T[] } {
  const active: T[] = []
  const finishedWithAt: { item: T; finishedAt: number; lastActiveAt: number; chatId: string }[] = []
  for (const item of items) {
    const chat = getChat(item)
    if (chat && shouldFoldFinishedTaskChat(chat, ctx)) {
      finishedWithAt.push({
        item,
        finishedAt: chat.finishedTask!.finishedAt,
        lastActiveAt: chat.lastActiveAt,
        chatId: chat.chatId
      })
    } else {
      active.push(item)
    }
  }
  finishedWithAt.sort(compareFinishedTaskChats)
  return { active, finishedTasks: finishedWithAt.map((entry) => entry.item) }
}

/** Earliest future timestamp when a finished-task chat's 24h post-speech hold will expire, or null if none. */
export function nextFinishedTaskFoldExpiry(
  chats: readonly Pick<FinishedTaskChatCandidate, 'lastActiveAt' | 'finishedTask'>[],
  now: number
): number | null {
  let earliest: number | null = null
  for (const chat of chats) {
    const until = finishedTaskSpokenGraceUntil(chat)
    if (until !== null && until > now && (earliest === null || until < earliest)) {
      earliest = until
    }
  }
  return earliest
}
