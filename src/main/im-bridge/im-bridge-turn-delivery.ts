// Pending IM turn-reply queue helpers and fallback-protected reply delivery.
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import { isAmbiguousDeliveryTimeout, isLarkPermanentRejection } from './feishu-send-outcome'
import { isGroupEmptyStreamError } from './telegram-group-guard'

export type PendingImDelivery = {
  id: string
  messageRef: string
  channel: ImBridgeChannelId
  dmChatId: string
  replyToMessageId?: string
  replyInThread?: boolean
  isGroupChat?: boolean
  conversationScopeKey?: string
  topicId?: string
  botId: string
  botName: string
  createdAt: number
  lastProgressAt?: number
  progressCount?: number
}

export const PENDING_TURN_TTL_MS = 24 * 60 * 60_000

export function prunePendingImDeliveries(
  map: Map<string, PendingImDelivery[]>,
  sessionId: string,
  now = Date.now()
): PendingImDelivery[] {
  const list = (map.get(sessionId) ?? []).filter((e) => now - e.createdAt < PENDING_TURN_TTL_MS)
  if (list.length === 0) {
    map.delete(sessionId)
  } else {
    map.set(sessionId, list)
  }
  return list
}

export function removePendingImDelivery(
  map: Map<string, PendingImDelivery[]>,
  sessionId: string,
  deliveryId: string
): void {
  const queue = map.get(sessionId)
  if (!queue) {
    return
  }
  const next = queue.filter((e) => e.id !== deliveryId)
  if (next.length === 0) {
    map.delete(sessionId)
  } else {
    map.set(sessionId, next)
  }
}

export type ImReplyDeliverFn = (input: {
  channel: ImBridgeChannelId
  dmChatId: string
  replyToMessageId?: string
  replyInThread?: boolean
  isGroupChat?: boolean
  botName: string
  text: string
  failed?: boolean
  plainTextFallback?: boolean
}) => Promise<void>

/** Delivers completed turn replies and sends a scrubbed plain-text fallback when primary delivery rejects. */
export async function deliverCompletedImReplies(args: {
  entries: readonly PendingImDelivery[]
  safeReply: string
  failed: boolean
  secrets: readonly string[]
  deliverReply: ImReplyDeliverFn
}): Promise<{ deliveredIds: string[]; failedIds: string[] }> {
  const deliveredIds: string[] = []
  const failedIds: string[] = []
  const deliverable: PendingImDelivery[] = []
  for (const entry of args.entries) {
    // Suppress noisy empty-LLM-stream errors inside shared group chats.
    if (entry.isGroupChat && args.failed && isGroupEmptyStreamError(args.safeReply)) {
      deliveredIds.push(entry.id)
      continue
    }
    deliverable.push(entry)
  }
  const outcomes = await Promise.allSettled(
    deliverable.map((entry) =>
      args.deliverReply({
        channel: entry.channel,
        dmChatId: entry.dmChatId,
        replyToMessageId: entry.replyToMessageId,
        replyInThread: entry.replyInThread,
        isGroupChat: entry.isGroupChat,
        botName: entry.botName,
        text: args.safeReply,
        failed: args.failed
      })
    )
  )
  for (let i = 0; i < outcomes.length; i += 1) {
    const outcome = outcomes[i]!
    const entry = deliverable[i]!
    if (outcome.status === 'fulfilled') {
      deliveredIds.push(entry.id)
      continue
    }
    const rawReason =
      outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason)
    if (entry.isGroupChat && isGroupEmptyStreamError(rawReason)) {
      deliveredIds.push(entry.id)
      continue
    }
    const safeReason = scrubDirectToolText(rawReason, args.secrets).slice(0, 200)
    console.warn(
      `[im-bridge] turn reply delivery failed (${entry.channel}/${entry.botName}): ${safeReason}`
    )
    // Never blindly double-send on Feishu ambiguous timeout (`delivery: 'unknown'`) or permanent rejection.
    if (
      entry.channel === 'feishu' &&
      (isAmbiguousDeliveryTimeout(outcome.reason) || isLarkPermanentRejection(outcome.reason))
    ) {
      failedIds.push(entry.id)
      continue
    }
    const fallbackOk = await args
      .deliverReply({
        channel: entry.channel,
        dmChatId: entry.dmChatId,
        replyToMessageId: entry.replyToMessageId,
        replyInThread: entry.replyInThread,
        isGroupChat: entry.isGroupChat,
        botName: entry.botName,
        text: `[Pelago] Failed to deliver reply from ${entry.botName} (${safeReason || 'transport error'}). Open Pelago Desktop to view the full output.`,
        failed: true,
        plainTextFallback: true
      })
      .then(() => true)
      .catch(() => false)
    if (fallbackOk) {
      deliveredIds.push(entry.id)
    } else {
      failedIds.push(entry.id)
    }
  }
  return { deliveredIds, failedIds }
}
