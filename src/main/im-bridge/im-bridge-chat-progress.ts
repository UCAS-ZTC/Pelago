// Long-task IM progress heartbeats & live turn completion delivery handler.
import type { AgentSessionTurnCompletionEvent } from '../../shared/agent-session/view/agent-session-turn-completion-wire'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  filterAuthorizedEntries,
  type OwnerTargetVerifier
} from './im-bridge-chat-recovery'
import type { ImChatRouterHost } from './im-bridge-chat-router'
import { sanitizeImInlineText } from './im-bridge-command-format'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import type { ImBridgeDbRemote } from './im-bridge-sqlite-ops'
import {
  deliverCompletedImReplies,
  formatCompletedImTurnText,
  prunePendingImDeliveries,
  readCompletedImTurnSnapshot,
  removePendingImDelivery,
  type ImReplyDeliverFn,
  type PendingImDelivery
} from './im-bridge-turn-reply'

export const DEFAULT_PROGRESS_INTERVAL_MS = 3 * 60_000
export const MAX_PROGRESS_HEARTBEATS_PER_TURN = 6

/** Emits low-noise localized progress updates to verified paired owner DMs for genuinely running long tasks. */
export async function emitLongTaskProgressHeartbeats(input: {
  pendingBySession: Map<string, PendingImDelivery[]>
  db?: ImBridgeDbRemote
  deliverProgress: (args: {
    channel: ImBridgeChannelId
    dmChatId: string
    replyToMessageId?: string
    botName: string
    text: string
  }) => Promise<void>
  verifyOwnerTarget?: OwnerTargetVerifier
  isSessionAwaitingPrompt?: (sessionId: string) => boolean
  locale?: ImBridgeLocale
  progressIntervalMs?: number
  now?: number
  isDisposed: () => boolean
}): Promise<number> {
  const intervalMs = input.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS
  if (intervalMs <= 0) {
    return 0
  }
  const now = input.now ?? Date.now()
  const copy = imCopy(input.locale)
  let sent = 0
  for (const sessionId of Array.from(input.pendingBySession.keys())) {
    if (input.isDisposed()) {
      break
    }
    const queue = prunePendingImDeliveries(input.pendingBySession, sessionId, now)
    if (queue.length === 0 || input.isSessionAwaitingPrompt?.(sessionId)) {
      continue
    }
    for (const entry of Array.from(queue)) {
      if (input.isDisposed()) {
        break
      }
      const count = entry.progressCount ?? 0
      const last = entry.lastProgressAt ?? entry.createdAt
      if (count >= MAX_PROGRESS_HEARTBEATS_PER_TURN || now - last < intervalMs) {
        continue
      }
      if (input.verifyOwnerTarget) {
        const validOwner = await input.verifyOwnerTarget(entry.channel, entry.dmChatId).catch(() => false)
        if (!validOwner) {
          removePendingImDelivery(input.pendingBySession, sessionId, entry.id)
          await input.db?.deletePendingReply(entry.id).catch(() => undefined)
          continue
        }
      }
      const elapsedMin = Math.max(1, Math.round((now - entry.createdAt) / 60_000))
      const safeBot = sanitizeImInlineText(entry.botName, 48) || 'Agent'
      const text = copy.progressHeartbeat(safeBot, elapsedMin)
      const ok = await input
        .deliverProgress({
          channel: entry.channel,
          dmChatId: entry.dmChatId,
          replyToMessageId: entry.replyToMessageId,
          botName: entry.botName,
          text
        })
        .then(() => true)
        .catch(() => false)
      if (ok) {
        entry.lastProgressAt = now
        entry.progressCount = count + 1
        await input.db?.updatePendingReplyProgress(entry.id, now, entry.progressCount).catch(() => undefined)
        sent += 1
      }
    }
  }
  return sent
}

/** Handles a live session turn completion event and removes delivered replies from SQLite. */
export async function processCompletedImTurnEvent(input: {
  host: ImChatRouterHost
  event: Extract<AgentSessionTurnCompletionEvent, { type: 'completion' }>
  pendingBySession: Map<string, PendingImDelivery[]>
  db?: ImBridgeDbRemote
  deliverReply: ImReplyDeliverFn
  verifyOwnerTarget?: OwnerTargetVerifier
  collectSecrets: () => Promise<string[]>
  isDisposed: () => boolean
  onPendingChanged?: () => void
}): Promise<void> {
  if (input.isDisposed() || (input.event.completion.awaitingUser && input.event.completion.outcome === 'success')) {
    return
  }
  const queue = prunePendingImDeliveries(input.pendingBySession, input.event.completion.sessionId)
  if (queue.length === 0) {
    return
  }
  const read = await readCompletedImTurnSnapshot(
    (sid) => input.host.journalReads(sid),
    input.event.completion.sessionId,
    input.event.completion.turnId,
    input.event.completion.journalCursor
  )
  if (!read.ok || input.isDisposed()) {
    return
  }
  const matchedRaw = queue.filter((entry) => read.matchedRefs.has(entry.messageRef))
  if (matchedRaw.length === 0) {
    return
  }
  const matched = await filterAuthorizedEntries(
    matchedRaw,
    input.verifyOwnerTarget,
    input.pendingBySession,
    input.event.completion.sessionId,
    input.db
  )
  if (matched.length === 0) {
    return
  }
  const { text: combined, failed } = formatCompletedImTurnText(input.event.completion, read.rawReply)
  const secrets = await input.collectSecrets().catch(() => [])
  if (input.isDisposed()) {
    return
  }
  const safeReply = scrubDirectToolText(combined, secrets)
  const { deliveredIds, failedIds } = await deliverCompletedImReplies({
    entries: matched,
    safeReply,
    failed,
    secrets,
    deliverReply: input.deliverReply
  })
  for (const id of deliveredIds) {
    removePendingImDelivery(input.pendingBySession, input.event.completion.sessionId, id)
    await input.db?.deletePendingReply(id).catch(() => undefined)
  }
  for (const id of failedIds) {
    await input.db?.markPendingReplyError(id, 'transient delivery error', Date.now()).catch(() => undefined)
  }
  if (deliveredIds.length > 0) {
    input.onPendingChanged?.()
  }
}
