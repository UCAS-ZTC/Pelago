// Durable SQLite recovery & multi-turn journal catch-up for ImBridgeChatRouter.
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImChatRouterHost } from './im-bridge-chat-router'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import type { ImBridgeDbRemote } from './im-bridge-sqlite-ops'
import type { DurableImPendingReply } from './im-bridge-sqlite-schema'
import {
  deliverCompletedImReplies,
  PENDING_TURN_TTL_MS,
  prunePendingImDeliveries,
  readCompletedImTurnSnapshot,
  removePendingImDelivery,
  type ImReplyDeliverFn,
  type ImTurnJournalReader,
  type PendingImDelivery
} from './im-bridge-turn-reply'

export type OwnerTargetVerifier = (channel: ImBridgeChannelId, dmChatId: string) => Promise<boolean>

export function toDurablePendingReply(
  sessionId: string,
  entry: PendingImDelivery
): DurableImPendingReply {
  return {
    id: entry.id,
    sessionId,
    messageRef: entry.messageRef,
    channel: entry.channel,
    dmChatId: entry.dmChatId,
    ...(entry.replyToMessageId ? { replyToMessageId: entry.replyToMessageId } : {}),
    botId: entry.botId,
    botName: entry.botName,
    createdAt: entry.createdAt,
    updatedAt: Date.now(),
    lastProgressAt: entry.lastProgressAt ?? entry.createdAt,
    progressCount: entry.progressCount ?? 0,
    status: 'pending'
  }
}

export function fromDurablePendingReply(row: DurableImPendingReply): PendingImDelivery {
  return {
    id: row.id,
    messageRef: row.messageRef,
    channel: row.channel,
    dmChatId: row.dmChatId,
    ...(row.replyToMessageId ? { replyToMessageId: row.replyToMessageId } : {}),
    botId: row.botId,
    botName: row.botName,
    createdAt: row.createdAt,
    lastProgressAt: row.lastProgressAt,
    progressCount: row.progressCount
  }
}

/** Loads non-expired persisted pending replies from SQLite into memory (propagates DB read errors for retry). */
export async function hydratePendingRepliesFromDb(
  db: ImBridgeDbRemote | undefined,
  pendingBySession: Map<string, PendingImDelivery[]>,
  now = Date.now()
): Promise<number> {
  if (!db) {
    return 0
  }
  const cutoff = now - PENDING_TURN_TTL_MS
  await db.pruneExpiredPendingReplies(cutoff).catch(() => 0)
  const rows = await db.listPendingReplies(cutoff)
  let loaded = 0
  for (const row of rows) {
    const queue = pendingBySession.get(row.sessionId) ?? []
    if (!queue.some((e) => e.messageRef === row.messageRef)) {
      queue.push(fromDurablePendingReply(row))
      pendingBySession.set(row.sessionId, queue)
      loaded += 1
    }
  }
  return loaded
}

type SettledTurnCandidate = { turnId: string; failed: boolean }

function isTurnLifecycleSettled(state: string | undefined, steered: boolean | undefined): boolean {
  return Boolean(state && state !== 'running' && !steered)
}

function isTurnLifecycleFailed(state: string | undefined, outcome: string | undefined): boolean {
  if (state === 'interrupted' || state === 'unverifiable' || state === 'failed' || state === 'cancelled') {
    return true
  }
  return Boolean(outcome && outcome !== 'success')
}

async function collectRecentSettledTurns(reader: ImTurnJournalReader): Promise<SettledTurnCandidate[]> {
  const candidates: SettledTurnCandidate[] = []
  if (reader.visitItems) {
    try {
      await reader.visitItems({ kinds: ['turn'] }, (itemId, _sequence, body) => {
        if (body.kind !== 'turn') {
          return
        }
        const turnBody = body as {
          turnId?: string
          state?: string
          outcome?: string
          steered?: boolean
        }
        const turnId = turnBody.turnId || itemId
        if (turnId && isTurnLifecycleSettled(turnBody.state, turnBody.steered)) {
          candidates.push({ turnId, failed: isTurnLifecycleFailed(turnBody.state, turnBody.outcome) })
        }
      })
    } catch {
      // Fall through to newestTurn().
    }
  }
  if (candidates.length > 0) {
    return candidates.toReversed().slice(0, 12)
  }
  const newest = await reader.newestTurn?.().catch(() => null)
  const turnId = newest?.turnId ?? newest?.itemId
  if (turnId && isTurnLifecycleSettled(newest?.state, newest?.steered)) {
    return [{ turnId, failed: isTurnLifecycleFailed(newest?.state, newest?.outcome) }]
  }
  return []
}

export async function filterAuthorizedEntries(
  entries: readonly PendingImDelivery[],
  verifyOwnerTarget: OwnerTargetVerifier | undefined,
  pendingBySession: Map<string, PendingImDelivery[]>,
  sessionId: string,
  db?: ImBridgeDbRemote
): Promise<PendingImDelivery[]> {
  if (!verifyOwnerTarget) {
    return [...entries]
  }
  const allowed: PendingImDelivery[] = []
  for (const e of entries) {
    const ok = await verifyOwnerTarget(e.channel, e.dmChatId).catch(() => false)
    if (ok) {
      allowed.push(e)
    } else {
      removePendingImDelivery(pendingBySession, sessionId, e.id)
      await db?.deletePendingReply(e.id).catch(() => undefined)
    }
  }
  return allowed
}

/** Reconciles settled turns for ONE serialized sessionId (supports multi-turn sessions & retry after errors). */
export async function reconcileSessionPendingReplies(input: {
  sessionId: string
  host: ImChatRouterHost
  pendingBySession: Map<string, PendingImDelivery[]>
  db?: ImBridgeDbRemote
  deliverReply: ImReplyDeliverFn
  collectSecrets: () => Promise<string[]>
  ensureBotChatSession: (botId: string) => Promise<string>
  verifyOwnerTarget?: OwnerTargetVerifier
  locale?: ImBridgeLocale
  isDisposed: () => boolean
  onPendingChanged?: () => void
}): Promise<number> {
  if (input.isDisposed()) {
    return 0
  }
  const queue = prunePendingImDeliveries(input.pendingBySession, input.sessionId)
  if (queue.length === 0) {
    return 0
  }
  const sampleBotId = queue[0]?.botId
  if (sampleBotId) {
    await input.ensureBotChatSession(sampleBotId).catch(() => undefined)
  }
  const reader = await input.host.journalReads(input.sessionId).catch(() => null)
  if (!reader || input.isDisposed()) {
    return 0
  }
  const settledTurns = await collectRecentSettledTurns(reader)
  let deliveredCount = 0
  const copy = imCopy(input.locale)
  for (const turn of settledTurns) {
    if (input.isDisposed()) {
      break
    }
    const liveQueue = input.pendingBySession.get(input.sessionId) ?? []
    if (liveQueue.length === 0) {
      break
    }
    const read = await readCompletedImTurnSnapshot(
      (sid) => input.host.journalReads(sid),
      input.sessionId,
      turn.turnId
    )
    if (!read.ok || input.isDisposed()) {
      continue
    }
    const matchedRaw = liveQueue.filter((e) => read.matchedRefs.has(e.messageRef))
    if (matchedRaw.length === 0) {
      continue
    }
    const matched = await filterAuthorizedEntries(
      matchedRaw,
      input.verifyOwnerTarget,
      input.pendingBySession,
      input.sessionId,
      input.db
    )
    if (matched.length === 0) {
      continue
    }
    const combined =
      read.rawReply || (turn.failed ? copy.recoveryInterruptedFallback : copy.recoveryDoneFallback)
    const secrets = await input.collectSecrets().catch(() => [])
    const safeReply = scrubDirectToolText(combined, secrets)
    const { deliveredIds, failedIds } = await deliverCompletedImReplies({
      entries: matched,
      safeReply,
      failed: turn.failed,
      secrets,
      deliverReply: input.deliverReply
    })
    for (const id of deliveredIds) {
      removePendingImDelivery(input.pendingBySession, input.sessionId, id)
      await input.db?.deletePendingReply(id).catch(() => undefined)
      deliveredCount += 1
    }
    for (const id of failedIds) {
      await input.db
        ?.markPendingReplyError(id, 'transient delivery error', Date.now())
        .catch(() => undefined)
    }
  }
  if (deliveredCount > 0) {
    input.onPendingChanged?.()
  }
  return deliveredCount
}
